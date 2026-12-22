#!/usr/bin/env node
// Self-test of the private channel (docs/relay.md), with everything on this computer:
//   the relay            relay/local.mjs: the same mailbox code the Cloudflare Worker runs
//   the machine          session.mjs, started the way the workflow starts it, with only the public settings
//   the client           client/bridge.py, talking to a stand-in for GitHub's API that "starts the machine"
// It checks that sessions work through the relay, what happens when the relay restarts or goes away, and that
// nothing a session saw or did is in anything public: the settings the run was started with, the run's log, or
// what the relay itself held.
//
// RELAY_TIMES=1 also prints the time each step took.

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startLocalRelay } from '../relay/local.mjs';
import { Mailboxes, LIMITS } from '../relay/core.mjs';
import { RelayLink, parseRelay, relayToken, newRelayKey, seal, open } from './channel.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const WIN = process.platform === 'win32';            // on Windows the machine is the real thing: Edge in a real window
const PY = WIN ? 'python' : 'python3';
const START = WIN ? ['--os', 'windows'] : [];
const client = path.join(here, '..', 'client', 'bridge.py');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-test-'));

// ------------------------------------------------------------------ the relay itself
console.log('The relay');
const key = newRelayKey();
const token = relayToken(Buffer.from(key, 'base64url'));
const relay = await startLocalRelay({ token });
const RELAY = `${relay.url}#${key}`;
const call = (method, p, body, auth = token) => fetch(relay.url + p, { method, body, headers: auth ? { authorization: `Bearer ${auth}` } : {} });
const sid = crypto.randomBytes(12).toString('hex');
{
  check('a caller without the token is turned away', (await call('GET', '/v1/health', null, null)).status === 401 && (await call('POST', `/v1/s/${sid}/m`, 'x', 'wrong'.padEnd(64, '0'))).status === 401);
  check('health answers a caller with the token', (await (await call('GET', '/v1/health')).json()).ok === true);
  const first = await (await call('POST', `/v1/s/${sid}/m`, 'one')).json();
  await call('POST', `/v1/s/${sid}/m`, 'two');
  const got = Buffer.from(await (await call('GET', `/v1/s/${sid}/m?after=0`)).arrayBuffer());
  check('frames come back numbered and in order', first.n === 1 && got.readUInt32BE(0) === 1 && got.subarray(8, 11).toString() === 'one' && got.subarray(19, 22).toString() === 'two');
  const again = Buffer.from(await (await call('GET', `/v1/s/${sid}/m?after=1&epoch=${first.epoch}`)).arrayBuffer());
  check('a confirmed frame is deleted; the rest stays until confirmed', again.readUInt32BE(0) === 2 && relay.sessions.get(sid).box('m').frames.length === 1);
  const stale = Buffer.from(await (await call('GET', `/v1/s/${sid}/m?after=9&epoch=someoldepoch`)).arrayBuffer());
  check('a confirmation from before a restart deletes nothing', stale.length > 0 && relay.sessions.get(sid).box('m').frames.length === 1);
  const t0 = Date.now();
  const waiting = call('GET', `/v1/s/${sid}/c?wait=20`).then((r) => r.arrayBuffer());
  await sleep(300);
  await call('POST', `/v1/s/${sid}/c`, 'now');
  const woke = Buffer.from(await waiting);
  const took = Date.now() - t0 - 300;
  check(`a waiting poll is answered the moment a frame arrives (${took} ms)`, woke.subarray(8).toString() === 'now' && took < 250);
  const two = [call('GET', `/v1/s/${sid}/pool?take=1&wait=3`).then((r) => r.arrayBuffer()), call('GET', `/v1/s/${sid}/pool?take=1&wait=3`).then((r) => r.arrayBuffer())];
  await sleep(200);
  await call('POST', `/v1/s/${sid}/pool`, 'claim');
  const sizes = (await Promise.all(two)).map((b) => b.byteLength).sort();
  check('"take" hands one frame to exactly one of two waiters', sizes[0] === 0 && sizes[1] === 13);
  check('a frame over the size limit is refused', (await call('POST', `/v1/s/${sid}/m`, Buffer.alloc(LIMITS.frame + 1))).status === 413);
  check('addresses that are not the relay\'s are refused', (await call('GET', '/v1/s/NOT-HEX/m')).status === 404 && (await call('GET', '/anything')).status === 404);
  await call('DELETE', `/v1/s/${sid}`);
  check('DELETE forgets the session', !relay.sessions.has(sid));
  let now = 1000;
  const boxes = new Mailboxes({ now: () => now });
  boxes.post('m', new Uint8Array([1, 2, 3]));
  now += (LIMITS.keepSeconds + 1) * 1000;
  check('a frame nobody collected is forgotten after ten minutes', (await boxes.get('m')).length === 0 && boxes.bytes === 0);
}

// ------------------------------------------------------------------ sealing
console.log('Sealing (end to end)');
{
  const k = parseRelay(RELAY).key;
  const a = new RelayLink({ url: relay.url, key: k, id: 'seal-1', me: 'client' }), b = new RelayLink({ url: relay.url, key: k, id: 'seal-1', me: 'machine' });
  const secret = 'canary-' + crypto.randomBytes(6).toString('hex');
  const big = crypto.randomBytes(7 * 1024 * 1024);
  const before = relay.state.seen.length;
  await a.send({ t: 'cmd', text: secret }, [{ name: 'a.bin', data: Buffer.from(secret) }, { name: 'big.bin', data: big }]);
  const [m] = await b.receive(1);
  check('a message with files arrives whole, in several frames when large', m && m.header.text === secret && m.files[0].data.toString() === secret && m.files[1].data.equals(big) && relay.state.seen.length - before === 3);
  check('what the relay held does not contain the message', !relay.state.seen.slice(before).some((f) => f.includes(secret)));
  const sealed = seal(a.sendKeys, { t: 'x' });
  const changed = Buffer.from(sealed); changed[20] ^= 1;
  const refuses = (keys, bytes) => { try { open(keys, bytes); return false; } catch { return true; } };
  check('a message changed on the way is refused', refuses(b.readKeys, changed) && !refuses(b.readKeys, sealed));
  check('a message for another session, or sent back the way it came, is refused', refuses(new RelayLink({ url: relay.url, key: k, id: 'seal-2', me: 'machine' }).readKeys, sealed) && refuses(a.readKeys, sealed));
  check('a different key cannot read it', refuses(new RelayLink({ url: relay.url, key: crypto.randomBytes(32), id: 'seal-1', me: 'machine' }).readKeys, sealed));
  // The client (Python) and the machine (Node) must agree byte for byte.
  const py = (code, input) => execFileSync(PY, ['-c', `import sys, json, base64\nsys.path.insert(0, ${JSON.stringify(path.dirname(client))})\nimport bridge\n${code}`], { input, env: { ...process.env, BRIDGE_RELAY: RELAY }, maxBuffer: 64 * 1024 * 1024 });
  const fromPy = py(`relay = bridge.load_relay()\nlink = bridge.RelayLink(relay, 'seal-3')\nsys.stdout.buffer.write(bridge.seal(link.send_keys, {'t': 'cmd', 'text': 'héllo ✓'}, [('f.txt', b'from python')]))`);
  const opened = open(new RelayLink({ url: relay.url, key: k, id: 'seal-3', me: 'machine' }).readKeys, fromPy);
  check('Node opens what Python sealed', opened.header.text === 'héllo ✓' && opened.files[0].data.toString() === 'from python');
  const toPy = seal(new RelayLink({ url: relay.url, key: k, id: 'seal-3', me: 'machine' }).sendKeys, { t: 'result', text: 'héllo ✓' }, [{ name: 'f.txt', data: Buffer.from('from node') }]);
  const back = py(`relay = bridge.load_relay()\nlink = bridge.RelayLink(relay, 'seal-3')\nh, files = bridge.open_sealed(link.read_keys, sys.stdin.buffer.read())\nprint(json.dumps([h, files[0][0], files[0][1].decode(), bridge.relay_token(relay[1])]))`, toPy);
  const [h, name, data, pyToken] = JSON.parse(back);
  check('Python opens what Node sealed, and both derive the same relay token', h.text === 'héllo ✓' && name === 'f.txt' && data === 'from node' && pyToken === token);
  const out = await new Promise((resolve) => { const p = spawn(PY, [client, 'relay', 'check'], { env: { ...process.env, BRIDGE_RELAY: RELAY } }); let o = ''; p.stdout.on('data', (b) => { o += b; }); p.stderr.on('data', (b) => { o += b; }); p.on('exit', () => resolve(o)); });
  check('bridge.py relay check sends a sealed message through and back', /ok$/.test(out.trim()), out);
}

// ------------------------------------------------------------------ a whole private session
console.log('A private session: client -> relay -> machine and back');
const canary = { path: 'private-page-' + crypto.randomBytes(5).toString('hex'), title: 'Title-' + crypto.randomBytes(5).toString('hex'), text: 'Body-' + crypto.randomBytes(5).toString('hex'), typed: 'Typed-' + crypto.randomBytes(5).toString('hex'), name: 'customer-' + crypto.randomBytes(4).toString('hex'),
  // files in and out: what a downloaded file holds, and the name and content of a file put into the page
  download: 'Export-' + crypto.randomBytes(5).toString('hex'), upload: 'Upload-' + crypto.randomBytes(5).toString('hex'), file: 'cv-' + crypto.randomBytes(4).toString('hex') + '.txt' };
const site = http.createServer((req, res) => {
  if (req.url === '/export') { res.writeHead(200, { 'content-type': 'text/csv', 'content-disposition': 'attachment; filename="export.csv"' }); return res.end(`id,value\n1,${canary.download}\n`); }
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(`<!doctype html><title>${canary.title}</title><body style="font:16px sans-serif"><h1>${canary.text}</h1><p>Requested ${req.url}</p><label>Note <input id="note" name="note"></label> <button onclick="document.querySelector('h1').textContent='clicked'">Go</button> <a id="export" href="/export">Export</a> <input type="file" id="cv" onchange="this.files[0].text().then((t) => { document.querySelector('#got').textContent = this.files[0].name + ': ' + t; })"><p id="got"></p><div style="height:3000px"></div></body>`);
});
await new Promise((r) => site.listen(0, '127.0.0.1', r));
const pageUrl = `http://127.0.0.1:${site.address().port}/${canary.path}`;

// A stand-in for GitHub: it records what the client makes public, and "starts a machine" on dispatch.
const pub = { dispatches: [], log: '' };
let machine = null;
const github = http.createServer(async (req, res) => {
  let body = '';
  for await (const c of req) body += c;
  const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(obj ? JSON.stringify(obj) : ''); };
  if (req.method === 'POST' && /\/dispatches$/.test(req.url)) {
    const d = JSON.parse(body);
    pub.dispatches.push(d);
    machine = spawn('node', [path.join(here, 'session.mjs')], {
      cwd: here, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, GITHUB_ACTIONS: 'true', SESSION_ID: d.inputs.id, SESSION_CONFIG: d.inputs.config, BRIDGE_RELAY: process.env.TEST_MACHINE_RELAY ?? RELAY, REPO_DIR: path.join(tmp, 'no-repo'), OUT_WT: path.join(tmp, 'no-out') },
    });
    machine.stdout.on('data', (b) => { pub.log += b; });
    machine.stderr.on('data', (b) => { pub.log += b; });
    machine.done = new Promise((r) => machine.on('exit', (code) => { machine.code = code; r(code); }));
    return send(204);
  }
  if (/\/actions\/workflows\/.*\/runs/.test(req.url)) {
    const d = pub.dispatches[pub.dispatches.length - 1];
    const over = machine && machine.code !== undefined;
    return send(200, { workflow_runs: d ? [{ display_title: d.inputs.id, status: over ? 'completed' : 'in_progress', conclusion: over ? (machine.code ? 'failure' : 'success') : null, html_url: 'https://github.test/run/1' }] : [] });
  }
  if (/\/git\/ref\/heads\//.test(req.url)) return send(200, { object: { sha: 'a'.repeat(40) } });
  if (/^\/repos\/[^/]+\/[^/]+$/.test(req.url)) return send(200, { default_branch: 'main' });
  pub.other = (pub.other || []).concat(`${req.method} ${req.url}`);
  send(404, { message: 'not found' });
});
await new Promise((r) => github.listen(0, '127.0.0.1', r));
const work = path.join(tmp, 'client');
await fs.mkdir(work, { recursive: true });
const times = [];
const bridge = (args, env = {}) => new Promise((resolve) => {
  const t0 = Date.now();
  const p = spawn(PY, [client, ...args], { cwd: work, env: { ...process.env, BRIDGE_API: `http://127.0.0.1:${github.address().port}`, BRIDGE_REPO: 'someone/somerepo', GH_TOKEN: 'test-token', BRIDGE_RELAY: RELAY, ...env } });
  let out = '';
  p.stdout.on('data', (b) => { out += b; }); p.stderr.on('data', (b) => { out += b; });
  p.on('exit', (code) => { const ms = Date.now() - t0; times.push([args.slice(1).join(' '), ms]); resolve({ code, out, ms }); });
});
const result = async (seq) => JSON.parse(await fs.readFile(path.join(work, 'bridge-sessions', (await fs.readdir(path.join(work, 'bridge-sessions')))[0], String(seq).padStart(4, '0'), 'result.json'), 'utf8'));
const exists = (p) => fs.access(p).then(() => true, () => false);

{
  const start = await bridge(['session', 'start', ...START, '--url', pageUrl, '--id', canary.name, '--private', '--no-brief', 'relay self-test', '--timeout', '180']);
  const r0 = start.code === 0 ? await result(0) : {};
  check('the session starts and the first look comes back through the relay', start.code === 0 && r0.title === canary.title && r0.files?.includes('shot.jpg'), start.out.slice(-600));
  check('the result is stamped as sent through the private relay', /sent through private relay \(encrypted end to end\)/.test(r0.conditions?.line || ''), r0.conditions?.line);
  const sessionDir = path.join(work, 'bridge-sessions', (await fs.readdir(path.join(work, 'bridge-sessions')))[0]);
  const shot = await fs.readFile(path.join(sessionDir, '0000', 'shot.jpg')).catch(() => Buffer.alloc(0));
  check('the screenshot arrived as a picture', shot.length > 3000 && shot[0] === 0xff && shot[1] === 0xd8);

  const typed = await bridge(['session', 'do', 'type', 'Note', canary.typed]);
  const r1 = typed.code === 0 ? await result(1) : {};
  check('a command is carried out and answered', typed.code === 0 && r1.ok === true, typed.out.slice(-400));
  const ev = await bridge(['session', 'do', '--json', JSON.stringify({ action: 'evaluate', script: 'document.querySelector("#note").value' })]);
  check('the page really received what was typed', ev.code === 0 && (await result(2)).value === canary.typed, ev.out.slice(-300));
  const several = await bridge(['session', 'do', 'scroll 400', 'observe']);
  check('several actions in one command', several.code === 0 && (await result(3)).results?.length === 2 && await exists(path.join(sessionDir, '0003', '2', 'shot.jpg')), several.out.slice(-300));

  // Only what changed: typing changed one small part of the window, waiting changed nothing.
  const sd = (n) => path.join(sessionDir, String(n).padStart(4, '0'));
  check('a step is answered with the part of the window that changed, and where it sits', r1.screen?.changed === 'part' && r1.files.includes('changed.jpg') && !r1.files.includes('shot.jpg') && r1.screen.box[2] < r1.screen.of[0] / 2 && (await fs.stat(path.join(sd(1), 'changed.jpg'))).size < shot.length / 3, JSON.stringify(r1.screen));
  const r2 = await result(2);
  check('a step that changed nothing on screen sends no picture and says so', r2.screen?.changed === 'nothing' && !r2.files.some((f) => /\.jpg$/.test(f)) && /looks the same as after step 1/.test(r2.screen.note), JSON.stringify([r2.screen, r2.files]));
  const whole = await bridge(['session', 'do', '--json', JSON.stringify({ action: 'wait', ms: 50, full: true })]);
  const rw = whole.code === 0 ? await result(4) : {};
  check('the whole window on request', rw.files?.includes('shot.jpg') && rw.screen?.changed === 'whole window asked for', JSON.stringify([rw.screen, rw.files]));

  // The relay loses its memory (a restart): the next command must still be answered.
  relay.restart();
  const afterRestart = await bridge(['session', 'do', 'observe']);
  check('after the relay restarts, the next command is still answered', afterRestart.code === 0 && (await result(5)).ok === true, afterRestart.out.slice(-400));
  // The relay goes away for a few seconds while a command is on its way.
  relay.state.down = true;
  setTimeout(() => { relay.state.down = false; }, 3500);
  const through = await bridge(['session', 'do', 'observe']);
  check('a relay that is away for a few seconds delays a command, and does not lose it', through.code === 0 && (await result(6)).ok === true && through.ms > 3000, through.out.slice(-400));
  const status = await bridge(['session', 'status']);
  check('status is asked of the machine itself', status.code === 0 && /"state": "ready"/.test(status.out) && /"lastSeq": 6/.test(status.out), status.out.slice(-300));

  // Files in and out, privately: a download comes back through the relay, a file goes in with its command.
  const down = await bridge(['session', 'do', 'download', 'selector=#export']);
  const r7 = down.code === 0 ? await result(7) : {};
  const got = await fs.readFile(path.join(sd(7), 'downloads', 'export.csv'), 'utf8').catch(() => '');
  check('a file the page downloads comes back through the relay', r7.ok === true && got.includes(canary.download) && /downloaded: export\.csv/.test(down.out), down.out.slice(-400));
  await fs.writeFile(path.join(work, canary.file), canary.upload);
  const up = await bridge(['session', 'do', 'upload', 'selector=#cv', canary.file]);
  const seen = await bridge(['session', 'do', '--json', JSON.stringify({ action: 'evaluate', script: 'document.querySelector("#got").textContent' })]);
  check('a file sent with a command goes into the page, through the relay', up.code === 0 && (await result(8)).ok === true && (await result(9)).value === `${canary.file}: ${canary.upload}` && /through the private relay/.test(up.out), up.out.slice(-400) + seen.out.slice(-200));

  const end = await bridge(['session', 'end']);
  await Promise.race([machine.done, sleep(WIN ? 120000 : 20000)]);   // a Windows machine first puts its display settings back
  check('the session ends, the machine stops, and the relay forgets it', end.code === 0 && machine.code === 0 && relay.sessions.size <= 1, `${end.out.slice(-200)} code=${machine.code} sessions=${relay.sessions.size}`);

  // ---- nothing about the session anywhere public
  console.log('Nothing about the session in anything public');
  const d = pub.dispatches[0];
  const cfg = JSON.parse(d.inputs.config);
  check('the run is started with only the kind of machine: no address, no options, no name', Object.keys(cfg).sort().join() === (WIN ? 'browser,channel,os' : 'browser,channel') && cfg.channel === 'relay' && /^p[0-9a-f]{16}$/.test(d.inputs.id) && Object.keys(d.inputs).sort().join() === 'config,id', JSON.stringify(d.inputs));
  const secrets = [canary.path, canary.title, canary.text, canary.typed, canary.name, pageUrl, '127.0.0.1:' + site.address().port, 'evaluate', 'querySelector', '#note', canary.download, canary.upload, canary.file, 'export.csv'];
  const inLog = secrets.filter((s) => pub.log.includes(s));
  console.log(pub.log.trim().split('\n').map((l) => '        | ' + l).join('\n'));
  check('the run\'s log (above, complete) says only that steps happened', inLog.length === 0 && /step 1 done/.test(pub.log) && /session ended: ended by client/.test(pub.log), `found: ${inLog.join(', ')}`);
  const held = Buffer.concat(relay.state.seen);
  const inRelay = [...secrets, 'JFIF', '"action"', '"result"'].filter((s) => held.includes(s));
  check(`what passed through the relay (${relay.state.seen.length} frames, ${Math.round(held.length / 1024)} KB) holds none of it in readable form`, inRelay.length === 0, `found: ${inRelay.join(', ')}`);
  check('the machine made no results branch or folder, and the client asked GitHub for nothing else', !(await exists(path.join(tmp, 'no-out'))) && !(await exists(path.join(tmp, 'no-repo'))) && !pub.other, JSON.stringify(pub.other));
  check('the session file on the client holds no key', !(await fs.readFile(path.join(work, 'bridge-sessions', '..', '.bridge-session.json'), 'utf8').catch(() => '')).includes(key));
}

// ------------------------------------------------------------------ a machine kept warm
console.log('A machine started ahead of need');
{
  const n = pub.dispatches.length, logFrom = pub.log.length;
  const warm = await bridge(['session', 'warm', ...START, '--minutes', '3']);
  const w = pub.dispatches[n] || { inputs: { config: '{}' } };
  check('session warm starts a machine with nothing but its kind', warm.code === 0 && pub.dispatches.length === n + 1 && /^w[0-9a-f]{16}$/.test(w.inputs.id) && JSON.parse(w.inputs.config).warm === true && !/url|device/.test(w.inputs.config), warm.out);
  for (let i = 0; i < 200 && !/warm and waiting/.test(pub.log.slice(logFrom)); i++) await sleep(100);
  const start = await bridge(['session', 'start', ...START, '--url', pageUrl, '--private', '--no-brief', 'warm', '--timeout', '120']);
  check(`the next private session takes the waiting machine instead of starting one (ready in ${start.ms} ms)`, start.code === 0 && pub.dispatches.length === n + 1 && /kept warm/.test(start.out) && /claimed by a client/.test(pub.log.slice(logFrom)), start.out.slice(-400));
  check('...and its log still says nothing about the session', !pub.log.slice(logFrom).includes(canary.path) && !pub.log.slice(logFrom).includes('127.0.0.1'), pub.log.slice(logFrom));
  const act = await bridge(['session', 'do', 'observe']);
  const end = await bridge(['session', 'end']);
  await Promise.race([machine.done, sleep(WIN ? 120000 : 20000)]);
  check('the claimed machine works and ends like any other', act.code === 0 && end.code === 0 && machine.code === 0, `${act.out.slice(-200)} ${end.out.slice(-200)}`);
  const cold = await bridge(['session', 'start', ...START, '--url', pageUrl, '--private', '--no-brief', 'cold', '--timeout', '120']);
  check('with no machine waiting, one is started as usual', cold.code === 0 && pub.dispatches.length === n + 2 && !/kept warm/.test(cold.out), cold.out.slice(-300));
  await bridge(['session', 'end']);
  await Promise.race([machine.done, sleep(WIN ? 120000 : 20000)]);
}

// ------------------------------------------------------------------ when the relay cannot be used
console.log('When the relay cannot be used');
{
  relay.state.down = true;
  const n = pub.dispatches.length;
  const refused = await bridge(['session', 'start', ...START, '--url', pageUrl, '--private', '--no-brief', 'relay down']);
  check('--private with the relay down starts nothing and says why', refused.code !== 0 && pub.dispatches.length === n && /could not be reached/.test(refused.out) && /Nothing was started/.test(refused.out), refused.out);
  relay.state.down = false;
  const none = await bridge(['session', 'start', ...START, '--url', pageUrl, '--private', '--no-brief', 'no relay'], { BRIDGE_RELAY: '', HOME: path.join(tmp, 'empty-home'), USERPROFILE: path.join(tmp, 'empty-home') });
  check('--private without a relay set up starts nothing', none.code !== 0 && pub.dispatches.length === n && /needs a relay/.test(none.out), none.out);
  // A machine whose repository has no (or a wrong) BRIDGE_RELAY secret: it says so in one line and stops.
  process.env.TEST_MACHINE_RELAY = '';
  const noSecret = await bridge(['session', 'start', ...START, '--url', pageUrl, '--private', '--no-brief', 'no secret', '--timeout', '60']);
  check('a machine without the BRIDGE_RELAY secret stops and the client says so at once', noSecret.code !== 0 && /The machine has stopped/.test(noSecret.out) && /has no BRIDGE_RELAY secret/.test(pub.log) && noSecret.ms < 40000, noSecret.out.slice(-300));
  process.env.TEST_MACHINE_RELAY = `${relay.url}#${newRelayKey()}`;
  const before = pub.log.length;
  const wrongKey = await bridge(['session', 'start', ...START, '--url', pageUrl, '--private', '--no-brief', 'wrong key', '--timeout', '60']);
  check('a machine with a different key is refused by the relay and says so', wrongKey.code !== 0 && /The relay refused this key/.test(pub.log.slice(before)) && !pub.log.slice(before).includes(canary.path), pub.log.slice(before));
  delete process.env.TEST_MACHINE_RELAY;
}

if (process.env.RELAY_TIMES) { console.log('Times (client command, start to finish):'); for (const [what, ms] of times) console.log(`  ${String(ms).padStart(6)} ms  ${what.replace(canary.typed, '<text>').replace(pageUrl, '<address>').slice(0, 60)}`); }
await relay.close(); site.close(); github.close();
await fs.rm(tmp, { recursive: true, force: true });
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
