mkdir -p out; sudo safaridriver --enable; safaridriver -p 4455 & sleep 1
cat > /tmp/p.mjs <<'J'
import fs from 'node:fs'; import { execSync } from 'node:child_process'; import http from 'node:http';
const t0 = Date.now(), say = (...a) => console.log(`[${((Date.now()-t0)/1000).toFixed(1)}]`, ...a);
const ask = async (m, p, b) => { const r = await fetch('http://localhost:4455' + p, { method: m, body: b ? JSON.stringify(b) : undefined, headers: { 'content-type': 'application/json' } }); const j = await r.json(); if (j.value && j.value.error) throw new Error(j.value.error + ': ' + j.value.message); return j.value; };
const tryit = async (n, f) => { const a = Date.now(); let t; try { const v = await Promise.race([f(), new Promise((_, no) => { t = setTimeout(() => no(new Error('8 s and no answer')), 8000); })]); say(n, JSON.stringify(v)?.slice(0, 900), `${Date.now()-a} ms`); return v; } catch (e) { say(n, 'FAILED', String(e.message).slice(0, 300)); } finally { clearTimeout(t); } };
const got = []; const srv = http.createServer((q, r) => { got.push(q.method + ' ' + q.url); r.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>t</title><script>window.first = window.__early; fetch("/atload", { method: "POST" }).catch(() => {})</script><form method=post action=/post><button id=p>send</button></form><iframe src="/f"></iframe>'.replace(q.url === '/f' ? /<iframe.*/ : /^$/, '')); }).listen(0); const base = `http://localhost:${srv.address().port}`;
let ses; for (const v of [true]) ses = await tryit('session', () => ask('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'safari', webSocketUrl: true, 'safari:experimentalWebSocketUrl': v, acceptInsecureCerts: false } } }));
ses ??= await ask('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'safari' } } });
const s = '/session/' + ses.sessionId, js = (script, ...args) => ask('POST', s + '/execute/sync', { script, args });
const u = ses.capabilities.webSocketUrl;
if (typeof u === 'string') {
  const ws = new WebSocket(u); await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; }); let id = 0; const w = new Map();
  ws.onmessage = (m) => { const j = JSON.parse(m.data); if (j.id !== undefined && w.has(j.id)) { w.get(j.id)(j); w.delete(j.id); } else say('EVENT', m.data.slice(0, 300)); };
  const bidi = (method, params = {}) => new Promise((ok, no) => { const i = ++id; w.set(i, (j) => (j.type === 'error' || j.error ? no(new Error(j.error + ': ' + j.message)) : ok(j.result))); ws.send(JSON.stringify({ id: i, method, params })); });
  await tryit('status', () => bidi('session.status'));
  const tree = await tryit('tree', () => bidi('browsingContext.getTree'));
  await tryit('preload', () => bidi('script.addPreloadScript', { functionDeclaration: '() => { window.__early = 1; }' }));
  await tryit('subscribe', () => bidi('session.subscribe', { events: ['network.beforeRequestSent'] }));
  await tryit('subscribe2', () => bidi('session.subscribe', { events: ['browsingContext.load', 'log.entryAdded', 'browsingContext.contextCreated'] }));
  await tryit('intercept', () => bidi('network.addIntercept', { phases: ['beforeRequestSent'] }));
  await tryit('net conditions', () => bidi('emulation.setNetworkConditions', { networkConditions: { type: 'offline' } }));
  await tryit('evaluate', () => bidi('script.evaluate', { expression: '1+1', target: { context: tree?.contexts?.[0]?.context }, awaitPromise: false }));
}
await tryit('open', () => ask('POST', s + '/url', { url: base })); await new Promise((r) => setTimeout(r, 700));
await tryit('early', () => js('return [window.first, window.__early, location.href]')); say(got.join(', '));
await tryit('size', async () => { fs.writeFileSync('/tmp/m.swift', `import CoreGraphics
let d = CGMainDisplayID(), a = CommandLine.arguments
for m in (CGDisplayCopyAllDisplayModes(d, nil) as! [CGDisplayMode]) where m.width == Int(a[1])! && m.height == Int(a[2])! { print(CGDisplaySetDisplayMode(d, m, nil).rawValue); break }`); const a = Date.now(); execSync('swiftc -O /tmp/m.swift -o /tmp/m'); const b = Date.now(); const o = execSync('/tmp/m 1600 900').toString(); return [b - a, Date.now() - b, o]; });
await new Promise((r) => setTimeout(r, 1500));
await tryit('maximize', () => ask('POST', s + '/window/maximize', {})); await tryit('now', () => js('return [innerWidth, innerHeight, screen.width, screen.height, devicePixelRatio]'));
execSync('screencapture -x -t jpg out/size.jpg');
await tryit('dark', async () => { execSync('defaults write -g AppleInterfaceStyle Dark; /usr/bin/osascript -l JavaScript -e \'$.NSDistributedNotificationCenter; ObjC.import("Foundation"); $.NSDistributedNotificationCenter.defaultCenter.postNotificationNameObjectUserInfoDeliverImmediately("AppleInterfaceThemeChangedNotification", $(), $(), true)\'', { timeout: 6000 }); await new Promise((r) => setTimeout(r, 1500)); return js('return matchMedia("(prefers-color-scheme: dark)").matches'); });
execSync('screencapture -x -t jpg out/dark.jpg');
await tryit('bars overlay', async () => { execSync('defaults write -g AppleShowScrollBars -string WhenScrolling'); execSync('/usr/bin/osascript -l JavaScript -e \'ObjC.import("Foundation"); $.NSDistributedNotificationCenter.defaultCenter.postNotificationNameObjectUserInfoDeliverImmediately("AppleShowScrollBarsSettingChanged", $(), $(), true)\'', { timeout: 6000 }); await js('document.body.style.height="9000px"'); await new Promise((r) => setTimeout(r, 1000)); return js('return innerWidth - document.documentElement.clientWidth'); });
await tryit('motion', async () => { execSync('defaults write com.apple.universalaccess reduceMotion -bool false; sudo defaults write com.apple.universalaccess reduceMotion -bool false'); await new Promise((r) => setTimeout(r, 500)); return js('return matchMedia("(prefers-reduced-motion: reduce)").matches'); });
await tryit('end', () => ask('DELETE', s));
await tryit('second session', async () => { ses = await ask('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'safari' } } }); const q = '/session/' + ses.sessionId; await ask('POST', q + '/url', { url: base }); const r = await ask('POST', q + '/execute/sync', { script: 'document.body.style.height="9000px"; return [matchMedia("(prefers-color-scheme: dark)").matches, matchMedia("(prefers-reduced-motion: reduce)").matches, innerWidth - document.documentElement.clientWidth]', args: [] }); return r; });
execSync('screencapture -x -t jpg out/second.jpg');
process.exit(0);
J
node /tmp/p.mjs; pkill safaridriver; exit 0
