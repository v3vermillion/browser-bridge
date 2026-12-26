mkdir -p out
echo "== system"; sw_vers; csrutil status; system_profiler SPDisplaysDataType | tail -25
/usr/libexec/PlistBuddy -c "Print CFBundleShortVersionString" /Applications/Safari.app/Contents/Info.plist
defaults read -g AppleShowScrollBars; defaults read -g AppleInterfaceStyle
echo "== inspector"; launchctl list | grep -i inspect; ls -la /private/tmp/com.apple.launchd.*/ 2>/dev/null | head; W=$(find /System/Library /usr/libexec -name 'webinspectord*' 2>/dev/null | head -5); echo "$W"
for w in $W; do [ -f "$w" ] && { strings "$w" | grep -iE "socket|RWI_|port" | head -20; codesign -d --entitlements - "$w" 2>&1 | head -40; }; done
echo "== driver"; time sudo safaridriver --enable; safaridriver --version
safaridriver -p 4455 & sleep 1
cat > /tmp/p.mjs <<'J'
import fs from 'node:fs'; import { execSync } from 'node:child_process';
const t0 = Date.now(), say = (...a) => console.log(`[${((Date.now()-t0)/1000).toFixed(1)}]`, ...a);
const ask = async (m, p, b) => { const r = await fetch('http://localhost:4455' + p, { method: m, body: b ? JSON.stringify(b) : undefined, headers: { 'content-type': 'application/json' } }); const j = await r.json(); if (j.value && j.value.error) throw new Error(j.value.error + ': ' + j.value.message); return j.value; };
let ses;
for (const caps of [{ browserName: 'safari', webSocketUrl: true }, { browserName: 'safari' }]) { try { ses = await ask('POST', '/session', { capabilities: { alwaysMatch: caps } }); say('session', JSON.stringify(ses.capabilities)); break; } catch (e) { say('caps', JSON.stringify(caps), e.message); } }
const s = '/session/' + ses.sessionId, js = (script, ...args) => ask('POST', s + '/execute/sync', { script, args });
const tryit = async (n, f) => { const a = Date.now(); try { say(n, JSON.stringify(await f()), `${Date.now()-a} ms`); } catch (e) { say(n, 'FAILED', e.message); } };
const shot = (n) => execSync(`screencapture -x -t jpg out/${n}.jpg`);
await tryit('open', () => ask('POST', s + '/url', { url: 'https://en.wikipedia.org/wiki/Web_browser' }));
await tryit('rect', () => ask('GET', s + '/window/rect'));
await tryit('page', () => js('return { inner: [innerWidth, innerHeight], outer: [outerWidth, outerHeight], at: [screenX, screenY], screen: [screen.width, screen.height, screen.availHeight], dpr: devicePixelRatio, bar: innerWidth - document.documentElement.clientWidth, wd: navigator.webdriver, ua: navigator.userAgent, dark: matchMedia("(prefers-color-scheme: dark)").matches, still: matchMedia("(prefers-reduced-motion: reduce)").matches, hover: matchMedia("(hover:hover)").matches }'));
await tryit('screen picture', () => shot('screen'));
await tryit('page picture', async () => { const b = Buffer.from(await ask('GET', s + '/screenshot'), 'base64'); fs.writeFileSync('out/page.png', b); return [b.readUInt32BE(16), b.readUInt32BE(20)]; });
await tryit('rect set', () => ask('POST', s + '/window/rect', { x: 0, y: 0, width: 1200, height: 800 }));
await tryit('maximize', () => ask('POST', s + '/window/maximize', {}));
await js(`document.body.innerHTML = '<input id=i style="position:fixed;left:100px;top:100px;width:200px;height:40px"><a id=a target=_blank href="/wiki/Safari" style="position:fixed;left:100px;top:200px;font-size:30px">newtab</a><div style="height:9000px"></div>'; window.ev = []; for (const t of ['mousemove','mousedown','click','keydown','input','wheel','contextmenu']) addEventListener(t, (e) => ev.push([t, e.isTrusted, e.clientX, e.key]), true)`);
const act = (actions) => ask('POST', s + '/actions', { actions });
const ptr = (x, y, button = 0) => act([{ type: 'pointer', id: 'm', parameters: { pointerType: 'mouse' }, actions: [{ type: 'pointerMove', x, y, duration: 100 }, { type: 'pointerDown', button }, { type: 'pointerUp', button }] }]);
await tryit('click', () => ptr(150, 120));
await tryit('type', () => act([{ type: 'key', id: 'k', actions: [...'Aé@z'].flatMap((v) => [{ type: 'keyDown', value: v }, { type: 'keyUp', value: v }]) }]));
await tryit('wheel', () => act([{ type: 'wheel', id: 'w', actions: [{ type: 'scroll', x: 300, y: 300, deltaX: 0, deltaY: 400, duration: 100 }] }]));
await new Promise((r) => setTimeout(r, 600));
await tryit('events', () => js('return { ev, v: i.value, y: scrollY }'));
await tryit('new tab', () => ptr(120, 215)); await new Promise((r) => setTimeout(r, 1500));
await tryit('handles', () => ask('GET', s + '/window/handles'));
await tryit('right click', () => ptr(400, 400, 2)); shot('rightclick');
await tryit('alert', async () => { await js('setTimeout(() => confirm("Really?"), 50)'); await new Promise((r) => setTimeout(r, 500)); shot('alert'); const t = await ask('GET', s + '/alert/text'); await ask('POST', s + '/alert/accept', {}); return t; });
await tryit('dark', async () => { execSync(`osascript -e 'tell app "System Events" to tell appearance preferences to set dark mode to true'`, { timeout: 15000 }); await new Promise((r) => setTimeout(r, 1000)); return js('return matchMedia("(prefers-color-scheme: dark)").matches'); }); shot('dark');
await tryit('bars', async () => { execSync('defaults write -g AppleShowScrollBars -string Always'); await new Promise((r) => setTimeout(r, 1500)); return js('return innerWidth - document.documentElement.clientWidth'); }); shot('bars');
await tryit('print', async () => (await ask('POST', s + '/print', {})).length);
await tryit('async', () => ask('POST', s + '/execute/async', { script: 'const d = arguments[arguments.length-1]; setTimeout(() => d(7), 50)', args: [] }));
await tryit('modes', () => { fs.writeFileSync('/tmp/m.swift', 'import CoreGraphics\nlet d = CGMainDisplayID()\nlet o = [kCGDisplayShowDuplicateLowResolutionModes: kCFBooleanTrue] as CFDictionary\nfor m in (CGDisplayCopyAllDisplayModes(d, o) as! [CGDisplayMode]) { print(m.width, m.height, m.pixelWidth, m.pixelHeight) }'); return execSync('swift /tmp/m.swift', { timeout: 120000 }).toString().trim().split('\n').join(' | '); });
await tryit('end', () => ask('DELETE', s));
J
node /tmp/p.mjs; pkill safaridriver
echo "== real Safari, no driver"; open -a Safari https://example.org; sleep 4; screencapture -x -t jpg out/plain.jpg
osascript -e 'tell application "Safari" to do JavaScript "innerWidth+\"x\"+innerHeight" in document 1' ; osascript -e 'tell application "System Events" to get position of window 1 of process "Safari"'
echo "== trust"; openssl req -x509 -newkey rsa:2048 -nodes -keyout /tmp/k -out /tmp/c -days 2 -subj /CN=probe 2>/dev/null; time sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain /tmp/c && echo trusted
ls -la out
