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
import { Mailboxes, LIMITS, SERVE_SECONDS, admit, parsePath } from '../relay/core.mjs';
import { RelayLink, parseRelay, relayToken, relaySid, newRelayKey, seal, open, makePass, newKeyPair, sharedSecret, sessionKey, sessionOffer, acceptOffer } from './channel.mjs';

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

// ------------------------------------------------------------------ session passes
console.log('Session passes: one session, while its machine serves it');
{
  const soon = () => Math.floor(Date.now() / 1000) + 600;
  const s1 = crypto.randomBytes(20).toString('hex'), s2 = crypto.randomBytes(20).toString('hex');
  const pass = makePass(token, s1, soon());
  const st = async (method, p, auth, body) => (await call(method, p, body, auth)).status;
  check('a pass opens nothing while no machine serves its session', await st('GET', `/v1/s/${s1}/c`, pass) === 403);
  check('only the relay\'s token can say that a session is served', await st('POST', `/v1/s/${s1}?serve=1`, pass) === 401 && await st('POST', `/v1/s/${s1}?serve=1`, token) === 200);
  const left = await (await call('POST', `/v1/s/${s1}/m`, 'from the client', pass)).json();
  const got = Buffer.from(await (await call('GET', `/v1/s/${s1}/m?after=0`, null, token)).arrayBuffer());
  check('while it is served, the pass leaves and collects frames in its own session', left.n === 1 && got.subarray(8).toString() === 'from the client' && await st('GET', `/v1/s/${s1}/c`, pass) === 200);
  await call('POST', `/v1/s/${s2}?serve=1`);
  check('the pass opens no other session, even one that is served, and not "health"', await st('GET', `/v1/s/${s2}/c`, pass) === 401 && await st('POST', `/v1/s/${s2}/m`, pass, 'x') === 401 && await st('GET', '/v1/health', pass) === 401);
  check('the pass cannot forget, close or serve its session', await st('DELETE', `/v1/s/${s1}`, pass) === 401 && await st('DELETE', `/v1/s/${s1}?close=1`, pass) === 401 && relay.sessions.get(s1).box('m').n === 1);
  const forged = (how) => { const [v, sid_, exp, sig] = pass.split('.'); return how === 'later' ? [v, sid_, Number(exp) + 3600, sig].join('.') : how === 'other' ? [v, s2, exp, sig].join('.') : [v, sid_, exp, crypto.createHmac('sha256', how).update(`browser-bridge pass v1|${sid_}|${exp}`).digest('base64url')].join('.'); };
  check('a pass whose time or session was changed is refused', await st('GET', `/v1/s/${s1}/c`, forged('later')) === 401 && await st('GET', `/v1/s/${s2}/c`, forged('other')) === 401);
  check('a pass signed with the relay\'s token itself, or with the relay key, is refused: only the derived signing key counts', await st('GET', `/v1/s/${s1}/c`, forged(token)) === 401 && await st('GET', `/v1/s/${s1}/c`, forged(Buffer.from(key, 'base64url'))) === 401 && await st('GET', `/v1/s/${s1}/c`, forged(crypto.createHmac('sha256', token).update('browser-bridge pass v1').digest())) === 200);
  const real = relay.state.now;
  relay.state.now = () => Date.now() + (SERVE_SECONDS + 1) * 1000;
  check(`a machine that stops saying it serves (it died): the pass opens nothing ${SERVE_SECONDS} seconds later`, await st('GET', `/v1/s/${s1}/c`, pass) === 403);
  relay.state.now = () => Date.now() + 601 * 1000;
  await call('POST', `/v1/s/${s1}?serve=1`);
  check('a pass that has run out is refused even while the session is served', await st('GET', `/v1/s/${s1}/c`, pass) === 401 && (await (await call('GET', `/v1/s/${s1}/c`, null, pass)).json()).error === 'pass ran out');
  relay.state.now = real;
  await call('POST', `/v1/s/${s1}?serve=1`);
  check('...and works again only because the clock was put back (the test\'s own doing)', await st('GET', `/v1/s/${s1}/c`, pass) === 200);
  const closed = await (await call('DELETE', `/v1/s/${s1}?close=1`)).json();
  check('a closed session refuses its pass, holds nothing, and cannot be served again', closed.closed === true && await st('GET', `/v1/s/${s1}/c`, pass) === 410 && await st('POST', `/v1/s/${s1}/m`, pass, 'x') === 410 && await st('POST', `/v1/s/${s1}?serve=1`, token) === 410 && relay.sessions.get(s1).bytes === 0);
  relay.restart();
  check('after the relay loses its memory the closed session is not open again: nobody serves it', await st('GET', `/v1/s/${s1}/c`, pass) === 403);

  // The Worker file itself (what runs on Cloudflare), with a stand-in for its Durable Objects.
  const worker = await import('../relay/worker.js');
  const objects = new Map();
  const env = { RELAY_TOKEN: token, MAILBOX: { idFromName: (n) => n, get: (id) => { if (!objects.has(id)) objects.set(id, new worker.Mailbox()); return objects.get(id); } } };
  const w = async (method, p, auth, extra = {}, body) => (await worker.default.fetch(new Request(`https://relay.test${p}`, { method, body, headers: { ...(auth ? { authorization: `Bearer ${auth}` } : {}), ...extra } }), env));
  const p2 = makePass(token, s2, soon());
  check('the Worker: no token or pass, no entry; health for the token only', (await w('GET', '/v1/health')).status === 401 && (await w('GET', '/v1/health', token)).status === 200 && (await w('GET', '/v1/health', p2)).status === 401);
  check('the Worker: a pass is refused until its session is served, then works there and nowhere else', (await w('GET', `/v1/s/${s2}/c`, p2)).status === 403 && (await w('POST', `/v1/s/${s2}?serve=1`, token)).status === 200 && (await w('POST', `/v1/s/${s2}/m`, p2, {}, 'hello')).status === 200 && (await w('GET', `/v1/s/${s1}/c`, p2)).status === 401);
  check('the Worker: a caller cannot name itself the token\'s holder (its own "x-relay-as" is replaced)', (await w('POST', `/v1/s/${s2}?serve=1`, p2, { 'x-relay-as': 'master' })).status === 401 && (await objects.get(s2).fetch(new Request(`https://relay.test/v1/s/${s2}?close=1`, { method: 'DELETE' }))).status === 403 && objects.get(s2).boxes.closed === false);
  check('the Worker: closing with the token ends the pass', (await w('DELETE', `/v1/s/${s2}?close=1`, token)).status === 200 && (await w('GET', `/v1/s/${s2}/c`, p2)).status === 410);
  check('a pass names its session and time only: it holds neither the token nor the key', !p2.includes(token) && !p2.includes(key) && /^bp1\.[a-f0-9]{40}\.\d{10}\.[A-Za-z0-9_-]{43}$/.test(p2));
}

// ------------------------------------------------------------------ the key agreement
console.log('A key per session: the key agreement (X25519)');
{
  const hex = (t) => Buffer.from(t, 'hex');
  // RFC 7748, section 6.1, with Node's own X25519.
  const alice = newKeyPair(hex('77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a')), bob = newKeyPair(hex('5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb'));
  check('Node\'s X25519 gives RFC 7748\'s test vector (section 6.1)', alice.public.toString('hex') === '8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a' && bob.public.toString('hex') === 'de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f'
    && sharedSecret(alice.privateKey, bob.public).toString('hex') === '4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742' && sharedSecret(bob.privateKey, alice.public).equals(sharedSecret(alice.privateKey, bob.public)));
  const py = (code, input) => execFileSync(PY, ['-c', `import sys, json, base64, os\nsys.path.insert(0, ${JSON.stringify(path.dirname(client))})\nimport bridge\n${code}`], { input, maxBuffer: 64 * 1024 * 1024 }).toString();
  // The client's plain-Python X25519 against Node's, both ways, on fresh keys.
  const N = 40, pairs = Array.from({ length: N }, () => ({ nodeSecret: crypto.randomBytes(32), pySecret: crypto.randomBytes(32) }));
  for (const p of pairs) p.node = newKeyPair(p.nodeSecret);
  const fromPy = JSON.parse(py(`rows = json.load(sys.stdin)\nout = []\nfor r in rows:\n    s, theirs = bytes.fromhex(r['py']), bytes.fromhex(r['nodePublic'])\n    out.append([bridge.x25519(s, bridge.X25519_BASE).hex(), bridge.shared_secret(s, theirs).hex(), bridge.x25519(bytes.fromhex(r['node']), bridge.X25519_BASE).hex()])\nprint(json.dumps(out))`,
    JSON.stringify(pairs.map((p) => ({ py: p.pySecret.toString('hex'), node: p.nodeSecret.toString('hex'), nodePublic: p.node.public.toString('hex') })))));
  const agree = pairs.filter((p, i) => {
    const [pyPublic, pyShared, pyOfNode] = fromPy[i];
    return newKeyPair(p.pySecret).public.toString('hex') === pyPublic && pyOfNode === p.node.public.toString('hex') && sharedSecret(p.node.privateKey, hex(pyPublic)).toString('hex') === pyShared;
  }).length;
  check(`the client's X25519 (plain Python) and Node's agree on ${N} fresh key pairs: public halves and shared secrets, both ways`, agree === N, `${agree} of ${N}`);
  const low = ['00'.repeat(32), '01' + '00'.repeat(31), 'e0eb7a7c3b41b8ae1656e3faf19fc46ada098deb9c32b1fd866205165f49b800', '5f9c95bca3508c24b1d0b1559c83ef5b04445cc4581c8e86d8224eddd09f1157', 'ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f'];
  const refused = low.filter((u) => { try { sharedSecret(alice.privateKey, hex(u)); return false; } catch { return true; } }).length;
  check('public halves that give everyone the same secret are refused on the machine too', refused === low.length, `${refused} of ${low.length}`);

  // An offer made by the machine's code, accepted by the client's (Python), and the other way round.
  const master = parseRelay(RELAY), id = 'p' + crypto.randomBytes(8).toString('hex');
  const mine = newKeyPair();
  const made = sessionOffer(master, id, mine.public.toString('hex'));
  const got = acceptOffer(mine, id, made.offer);
  check('the machine\'s offer opens for the client it was made for: the relay\'s address, the session\'s place there, a pass', got.relay === relay.url && got.sid === relaySid(master.key, id) && (await admit(`Bearer ${got.pass}`, token, parsePath(`/v1/s/${got.sid}/c`))).as === 'pass');
  const publicText = JSON.stringify(made.offer) + mine.public.toString('hex');
  check('what is public of it (both public halves, the sealed note) holds no address, pass, token or key', ![relay.url, '127.0.0.1', got.pass, got.pass.split('.')[3], token, key, got.key.toString('hex'), got.key.toString('base64')].some((t) => publicText.includes(t)) && !Buffer.from(made.offer.note, 'base64').includes(relay.url));
  const refuses = (run) => { try { run(); return false; } catch { return true; } };
  check('the offer does not open for anyone else, for another session, or with the machine\'s half replaced', refuses(() => acceptOffer(newKeyPair(), id, made.offer)) && refuses(() => acceptOffer(mine, 'p-another', made.offer)) && refuses(() => acceptOffer(mine, id, { ...made.offer, machine: newKeyPair().public.toString('hex') })));
  check('a start request without a usable public half is refused', refuses(() => sessionOffer(master, id, 'not-a-key')) && refuses(() => sessionOffer(master, id, '00'.repeat(32))));
  const pySecret = crypto.randomBytes(32);
  const forPy = sessionOffer(master, id, newKeyPair(pySecret).public.toString('hex'));
  const pyGot = JSON.parse(py(`o = json.load(sys.stdin)\nprint(json.dumps(bridge.accept_offer(bytes.fromhex(o['secret']), o['id'], o['offer'])))`, JSON.stringify({ secret: pySecret.toString('hex'), id, offer: forPy.offer })));
  check('the client (Python) opens the machine\'s offer and works out the same session key', pyGot.url === relay.url && pyGot.sid === forPy.link.sid && Buffer.from(pyGot.k, 'base64').equals(sessionKey(sharedSecret(newKeyPair(pySecret).privateKey, hex(forPy.offer.machine)), id, newKeyPair(pySecret).public, hex(forPy.offer.machine))));
  // The two ends of such a session talk through the relay: the machine with the token, the client with the pass.
  await made.link.serve();
  await got.link.send({ t: 'cmd', text: 'through the pass' });
  const [m] = await made.link.receive(1);
  await made.link.send({ t: 'result', text: 'and back' });
  const [r] = await got.link.receive(1);
  check('the two ends talk through the relay, sealed with the session key', m?.header.text === 'through the pass' && r?.header.text === 'and back');
  const other = new RelayLink({ url: relay.url, key: master.key, id, me: 'machine' });
  check('the relay key\'s own session keys do not open a session-key message (the session key is its own)', (await (async () => { await got.link.send({ t: 'cmd', text: 'again' }); const seen = await other.receive(1); return seen.length === 0 && other.refused >= 1; })()));
  await made.link.shut();
  let said = '';
  try { await got.link.receive(1); } catch (e) { said = e.message; }
  check('after the machine closes the session, the client\'s pass is refused in words', /the session has been closed/.test(said), said);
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
  res.end(`<!doctype html><title>${canary.title}</title><body style="font:16px sans-serif"><h1>${canary.text}</h1><p>Requested ${req.url}</p><label>Note <input id="note" name="note"></label> <button onclick="document.querySelector('h1').textContent='clicked'">Go</button><div style="height:3000px"></div><a id="export" href="/export">Export</a> <input type="file" id="cv" onchange="this.files[0].text().then((t) => { document.querySelector('#got').textContent = this.files[0].name + ': ' + t; })"><p id="got"></p></body>`);
});
await new Promise((r) => site.listen(0, '127.0.0.1', r));
const pageUrl = `http://127.0.0.1:${site.address().port}/${canary.path}`;

// A stand-in for GitHub: it records what the client makes public, and "starts a machine" on dispatch.
const pub = { dispatches: [], log: '', offers: [] };
let machine = null;
const origin = path.join(tmp, 'origin.git'), repoDir = path.join(tmp, 'repo');
execFileSync('git', ['init', '-q', '--bare', origin]);
execFileSync('git', ['init', '-q', repoDir]);
execFileSync('git', ['remote', 'add', 'origin', origin], { cwd: repoDir });
const branchFile = (branch, file) => { try { return execFileSync('git', ['--git-dir', origin, 'show', `refs/heads/${branch}:${file}`], { stdio: ['ignore', 'pipe', 'ignore'] }).toString(); } catch { return null; } };
const branches = () => execFileSync('git', ['--git-dir', origin, 'for-each-ref', '--format=%(refname:short)']).toString().trim().split('\n').filter(Boolean);
const github = http.createServer(async (req, res) => {
  let body = '';
  for await (const c of req) body += c;
  const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(obj ? JSON.stringify(obj) : ''); };
  if (req.method === 'POST' && /\/dispatches$/.test(req.url)) {
    const d = JSON.parse(body);
    pub.dispatches.push(d);
    // A session with a key of its own publishes one small note on a branch, so its machine gets a repository
    // (with a remote this test can read); every other private session gets none, and must not miss it.
    const keyed = /"key"/.test(d.inputs.config);
    machine = spawn('node', [path.join(here, 'session.mjs')], {
      cwd: here, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, GITHUB_ACTIONS: 'true', SESSION_ID: d.inputs.id, SESSION_CONFIG: d.inputs.config, BRIDGE_RELAY: process.env.TEST_MACHINE_RELAY ?? RELAY, REPO_DIR: keyed ? repoDir : path.join(tmp, 'no-repo'), OUT_WT: path.join(tmp, 'no-out'),
        GIT_AUTHOR_NAME: 'browser-bridge', GIT_AUTHOR_EMAIL: 'browser-bridge@users.noreply.github.com', GIT_COMMITTER_NAME: 'browser-bridge', GIT_COMMITTER_EMAIL: 'browser-bridge@users.noreply.github.com' },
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
  const wanted = /\/contents\/offer\.json\?ref=(bs-[A-Za-z0-9._-]+-key)$/.exec(req.url);
  if (wanted) {
    pub.offerAsked = (pub.offerAsked || 0) + 1;
    const text = branchFile(wanted[1], 'offer.json');
    if (text === null) return send(404, { message: 'Not Found' });
    pub.offers.push(text);
    res.writeHead(200, { 'content-type': 'application/vnd.github.raw' }); return res.end(text);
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
  const inRelay = [...secrets, '"action"', '"result"'].filter((s) => held.includes(s));
  check(`what passed through the relay (${relay.state.seen.length} frames, ${Math.round(held.length / 1024)} KB) holds none of it in readable form`, inRelay.length === 0, `found: ${inRelay.join(', ')}`);
  // The pictures: pieces of 32 bytes from every one that came back, and the first 11 bytes of any JPEG file. (Four
  // letters of it, "JFIF", are too few to look for: in this much encrypted data they turn up by chance, about once in
  // 550 runs, and did.)
  const pics = (await fs.readdir(sessionDir, { recursive: true })).filter((f) => f.endsWith('.jpg'));
  const pieces = [Buffer.from('ffd8ffe000104a46494600', 'hex')];
  for (const f of pics) { const b = await fs.readFile(path.join(sessionDir, f)); for (const at of [0, 0.25, 0.5, 0.75]) pieces.push(b.subarray(Math.floor(b.length * at), Math.floor(b.length * at) + 32)); }
  const bare = pieces.filter((b) => held.includes(b)).length;
  check(`...nor any piece of the ${pics.length} pictures that came back through it`, pics.length > 0 && bare === 0, `${bare} of ${pieces.length} pieces found`);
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

// ------------------------------------------------------------------ a session with a key of its own
console.log('A session with a key of its own: the client holds no relay key');
{
  // What a chat has: no BRIDGE_RELAY, no relay file. The machine has the relay key, as a repository secret.
  const bare = { BRIDGE_RELAY: '', HOME: path.join(tmp, 'empty-home'), USERPROFILE: path.join(tmp, 'empty-home') };
  await fs.rm(path.join(work, '.bridge-session.json'), { force: true });
  await fs.rm(path.join(work, 'bridge-sessions'), { recursive: true, force: true });
  const n = pub.dispatches.length, logFrom = pub.log.length, heldFrom = relay.state.seen.length;
  const start = await bridge(['session', 'start', ...START, '--url', pageUrl, '--id', canary.name, '--private', '--no-brief', 'session key', '--timeout', '180'], bare);
  const r0 = start.code === 0 ? await result(0) : {};
  check(`--private with no relay key here starts a private session with a key of its own (ready in ${start.ms} ms)`, start.code === 0 && r0.title === canary.title && /a key for this session is agreed/.test(start.out), start.out.slice(-600) + pub.log.slice(logFrom));
  check('the result is stamped: private relay, session key', /sent through private relay \(encrypted end to end, session key\)/.test(r0.conditions?.line || ''), r0.conditions?.line);
  const d = pub.dispatches[n] || { inputs: { config: '{}', id: '' } };
  const cfg = JSON.parse(d.inputs.config);
  check('the run is started with the kind of machine and the client\'s public half, nothing else', Object.keys(cfg).sort().join() === (WIN ? 'browser,channel,key,os' : 'browser,channel,key') && /^[0-9a-f]{64}$/.test(cfg.key) && /^p[0-9a-f]{16}$/.test(d.inputs.id), d.inputs.config);
  const typed = await bridge(['session', 'do', 'type', 'Note', canary.typed], bare);
  const ev = await bridge(['session', 'do', '--json', JSON.stringify({ action: 'evaluate', script: 'document.querySelector("#note").value' })], bare);
  check('commands are carried out and answered, with no relay key on the client', typed.code === 0 && ev.code === 0 && (await result(2)).value === canary.typed, typed.out.slice(-300) + ev.out.slice(-300));
  check(`a step takes as long as in any private session (${typed.ms} ms)`, typed.ms < 6000, String(typed.ms));

  const sessionFile = path.join(work, '.bridge-session.json');
  const st = JSON.parse(await fs.readFile(sessionFile, 'utf8'));
  const masterKey = Buffer.from(key, 'base64url');
  check('the client holds the session\'s own key and pass, and neither the relay key nor the relay\'s token', !!st.key?.pass && !JSON.stringify(st).includes(key) && !JSON.stringify(st).includes(token) && !Buffer.from(st.key.k, 'base64').equals(masterKey));
  if (!WIN) check('...in a file only its owner can read', ((await fs.stat(sessionFile)).mode & 0o777) === 0o600);
  check('the client\'s output never shows the key or the pass', ![st.key.k, st.key.pass, st.key.pass.split('.')[3]].some((t) => (start.out + typed.out + ev.out).includes(t)));
  // Everything public: what the run was started with, its log, the note on the branch.
  const publicText = d.inputs.config + d.inputs.id + pub.log.slice(logFrom) + pub.offers.join('');
  const sk = Buffer.from(st.key.k, 'base64');
  const leaked = [st.key.pass, st.key.pass.split('.')[3], st.key.k, sk.toString('hex'), sk.toString('base64url'), key, token, relay.url, canary.path, canary.typed, canary.title].filter((t) => publicText.includes(t));
  check('nothing public (start request, run log, the note on the branch) holds the key, the pass, the relay\'s address or anything of the session', leaked.length === 0 && pub.offers.length >= 1 && /agreed a key for this session/.test(pub.log.slice(logFrom)), `found: ${leaked.join(', ')}`);
  const held = Buffer.concat(relay.state.seen.slice(heldFrom));
  check('what passed through the relay holds none of it in readable form', ![canary.path, canary.title, canary.typed, '"action"', st.key.k].some((t) => held.includes(t)));
  for (let i = 0; i < 50 && branches().length; i++) await sleep(100);
  check('the note is taken off the repository once the client has it', branches().length === 0, branches().join());

  // The pass: this session only, and only while its machine is there.
  const viaPass = (method, p, body) => fetch(relay.url + p, { method, body, headers: { authorization: `Bearer ${st.key.pass}` } }).then((r) => r.status);
  const elsewhere = relaySid(masterKey, 'p' + '0'.repeat(16));
  await call('POST', `/v1/s/${elsewhere}?serve=1`);
  check('the session\'s pass opens its own mailboxes and no other session\'s', await viaPass('GET', `/v1/s/${st.key.sid}/c?after=999999`) === 200 && await viaPass('GET', `/v1/s/${elsewhere}/c`) === 401 && await viaPass('GET', '/v1/health') === 401 && await viaPass('DELETE', `/v1/s/${st.key.sid}`) === 401);
  relay.restart();
  const afterRestart = await bridge(['session', 'do', 'observe'], bare);
  check(`after the relay restarts, the machine says it is there again and the next command is answered (${afterRestart.ms} ms)`, afterRestart.code === 0 && (await result(3)).ok === true, afterRestart.out.slice(-400));
  const warmTry = await bridge(['session', 'warm', ...START], bare);
  check('keeping a machine warm still needs the relay key, and says so', warmTry.code !== 0 && /set one up first/.test(warmTry.out), warmTry.out.slice(-200));

  const end = await bridge(['session', 'end'], bare);
  await Promise.race([machine.done, sleep(WIN ? 120000 : 30000)]);
  check('the session ends and the machine stops', end.code === 0 && machine.code === 0 && /session ended: ended by client/.test(pub.log.slice(logFrom)), `${end.out.slice(-200)} code=${machine.code}`);
  check('from then on the relay refuses the pass (closed), and still does after it loses its memory (nobody serves)', await viaPass('GET', `/v1/s/${st.key.sid}/c`) === 410 && (relay.restart(), await viaPass('GET', `/v1/s/${st.key.sid}/c`)) === 403 && await viaPass('POST', `/v1/s/${st.key.sid}/m`, 'x') === 403);
  check('the client has thrown the key away with the session', !(await exists(sessionFile)));

  // A machine that dies without closing: the pass stops by itself. (Not on Windows, where the machine is a real
  // desktop and killing it would leave Edge and the display settings behind for the checks that follow; the
  // relay's side of this is checked above on every system.)
  if (!WIN) {
  const again = await bridge(['session', 'start', ...START, '--url', pageUrl, '--private', '--no-brief', 'session key 2', '--timeout', '180'], bare);
  const st2 = again.code === 0 ? JSON.parse(await fs.readFile(sessionFile, 'utf8')) : { key: {} };
  machine.kill('SIGKILL');
  await machine.done;
  const real = relay.state.now;
  relay.state.now = () => Date.now() + (SERVE_SECONDS + 1) * 1000;
  const pass2 = (p) => fetch(relay.url + p, { headers: { authorization: `Bearer ${st2.key.pass}` } }).then((r) => r.status);
  check(`a machine that dies without closing: ${SERVE_SECONDS} seconds later its session's pass opens nothing`, again.code === 0 && await pass2(`/v1/s/${st2.key.sid}/c`) === 403);
  const dead = await bridge(['session', 'do', 'observe'], bare);
  check(`...and the client says so in words instead of waiting for its timeout (${Math.round(dead.ms / 1000)} s)`, dead.code !== 0 && /no machine is serving the session \(it has ended or stopped\)/.test(dead.out) && dead.ms < 60000, dead.out.slice(-300));
  relay.state.now = real;
  await fs.rm(sessionFile, { force: true });
  }

  // The repository has no relay key (or the machine cannot use it): the client says so at once.
  process.env.TEST_MACHINE_RELAY = '';
  const noSecret = await bridge(['session', 'start', ...START, '--url', pageUrl, '--private', '--no-brief', 'no secret', '--timeout', '60'], bare);
  check('with no BRIDGE_RELAY secret in the repository, a session-key start stops at once and says what is missing', noSecret.code !== 0 && /The machine has stopped/.test(noSecret.out) && /needs the repository secret BRIDGE_RELAY/.test(noSecret.out) && noSecret.ms < 40000, noSecret.out.slice(-300));
  delete process.env.TEST_MACHINE_RELAY;
  const publicStart = await bridge(['session', 'start', ...START, '--url', pageUrl, '--channel', 'git', '--no-brief', 'x', '--timeout', '1'], bare);
  check('without --private and without a relay key the client says the session is public, and how to make it private', /no relay key is set here/.test((await bridge(['session', 'start', ...START, '--url', pageUrl, '--no-brief', 'x', '--timeout', '1'], bare)).out) && !/no relay key is set here/.test(publicStart.out));
  await fs.rm(sessionFile, { force: true });
}

// ------------------------------------------------------------------ when the relay cannot be used
console.log('When the relay cannot be used');
{
  relay.state.down = true;
  const n = pub.dispatches.length;
  const refused = await bridge(['session', 'start', ...START, '--url', pageUrl, '--private', '--no-brief', 'relay down']);
  check('--private with the relay down starts nothing and says why', refused.code !== 0 && pub.dispatches.length === n && /could not be reached/.test(refused.out) && /Nothing was started/.test(refused.out), refused.out);
  relay.state.down = false;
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
