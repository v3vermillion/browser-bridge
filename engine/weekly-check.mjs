#!/usr/bin/env node
// The weekly self-check: runs each mode against a public page and says which item broke, if any.
// Run by .github/workflows/weekly-check.yml. Writes a report (markdown) and exits 1 if anything failed.
//
// Each capability of browser-bridge that depends on machines or software outside this repo adds one ITEM here:
//   { id, name, where: 'windows' | 'linux' | 'mac' | 'android', run(check, note), minutes? }   (an item is given 8 minutes unless it says)
// "check(name, passed, detail)" records one result; "note(text)" adds a line to the report.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startLocal } from './session.mjs';
import { missing } from './conditions.mjs';
import { onWindows } from './windows.mjs';

const OWN_WINDOWS = 'https://www.iana.org/help/example-domains';   // a public page that asks for windows of its own
const PAGE = process.env.CHECK_URL || 'https://en.wikipedia.org/wiki/Web_browser';
const OUT = process.env.CHECK_OUT || path.join(os.tmpdir(), 'bridge-weekly-check');
const LAST = process.env.CHECK_LAST || '';   // file with the versions seen by the previous check, if any

const ITEMS = [
  {
    // Real Android and Chrome in Google's emulator (docs/android.md), on a Linux machine of its own.
    id: 'android', name: 'Real Android and Chrome: taps, typing with its own keyboard, questions, back, camera, settings, files', where: 'android', minutes: 15,
    async run(check, note, versions) {
      const { Android } = await import('./android.mjs'), http = await import('node:http');
      const out = path.join(OUT, 'android'), sent = [], t0 = Date.now();
      const pages = http.createServer(async (q, r) => {
        if (q.method === 'POST') { sent.push(q.url); r.end('ok'); return; }
        if (q.url === '/list.csv') { r.setHeader('content-type', 'text/csv'); r.setHeader('content-disposition', 'attachment; filename="list.csv"'); r.end('a,b\n1,2\n'); return; }
        r.setHeader('content-type', 'text/html'); r.end(await fs.readFile(new URL('../ios/test-pages/phone.html', import.meta.url)));
      });
      await new Promise((ok) => pages.listen(8766, '127.0.0.1', ok));
      await fs.mkdir(path.join(out, 'sent'), { recursive: true }); await fs.writeFile(path.join(out, 'sent', 'names.csv'), 'a,b\n1,2\n');
      let phone, s;
      try {
        phone = await Android.prepare();
        await phone.adb.run(['reverse', 'tcp:8766', 'tcp:8766']);
        s = await startLocal({ url: PAGE.replace('//en.wiki', '//en.m.wiki'), outDir: out, filesDir: path.join(out, 'sent'), os: 'android', device: 'phone', phone });
      } catch (e) { check('an Android phone starts and Chrome opens a public page', false, String(e.message || e).split('\n')[0]); pages.close(); return; }
      const own = 'http://localhost:8766/', times = {};
      let seq = 0, last = null;
      const run = async (c) => { const r = await Promise.race([s.execute({ ...c, seq: ++seq }), new Promise((ok, no) => setTimeout(() => no(new Error(`step ${seq}, ${c.action}, did not end within 100 s`)), 100000).unref())]); if (r.files?.includes('shot.jpg')) last = seq; (times[c.action] ||= []).push(r.ms); if (!r.ok) console.log(`  step ${seq} ${c.action}: ${r.error}`); return r; };
      const say = check;
      check = (what, ok, why) => { say(what, ok, typeof why === 'string' ? why : JSON.stringify(why)); if (!ok && last) return show(`failed-${last}`, path.join(out, String(last).padStart(4, '0'), 'shot.jpg')); return null; };
      const picture = (name) => show(name, path.join(out, String(last).padStart(4, '0'), 'shot.jpg'));
      const value = async (script) => (await run({ action: 'evaluate', script, shot: false })).value;
      const said = () => value("document.getElementById('said').textContent"), touches = () => value('window.touches.splice(0)');
      // The phone's questions, one after the other, answered with the first of these words that is there.
      const answerAll = async (r, words) => { const asked = []; for (let i = 0; i < 4; i++) { for (let k = 0; !r.question && k < (i ? 2 : 6); k++) r = await run({ action: 'wait', ms: 700 }); if (!r.question) break; asked.push(r.question.line); if (i === 0) await picture('question'); r = await run({ action: 'answer', text: r.question.buttons.find((b) => words.test(b)) || r.question.buttons[0] }); } return { r, asked }; };
      try {
        let r = await run({ action: 'observe' });
        const c = r.conditions || {};
        note(`Started in ${Math.round((Date.now() - t0) / 1000)} s after the engine was installed (${r.startedIn}).`);
        note(`Conditions: ${c.line}`);
        versions['android'] = `${c.os?.value}, ${c.browser?.value}`;
        await picture('public-page');
        await check('Chrome on Android opens the public page, with its elements numbered', r.ok && /^https:/.test(r.url || '') && (r.elements || []).length > 5 && !r.question, r.error || [r.url, r.question, r.stateError]);
        await check('the stamp is complete: Android, Chrome and finger real, the phone Google\'s emulator', missing(c).length === 0 && c.browser?.how === 'real' && c.device?.how === 'emulated', c.line);
        await check('the look comes with the layout check in words', !!r.layout?.line, r.layoutError);
        r = await run({ action: 'swipe', direction: 'up' });
        await check('a swipe moves the public page', r.ok && r.scrollY > 100, r.error || `scrollY ${r.scrollY}`);
        r = await run({ action: 'goto', url: own }); await touches(); const screenIs = await value('innerWidth + "x" + devicePixelRatio');
        r = await run({ action: 'tap', text: 'Press me', until: 'Pressed' });
        let t = await touches();
        await check('a tap is a tap: touched, lifted, clicked, no menu', r.ok && r.until?.met && t.map((x) => x.kind).join() === 'touchstart,touchend,click' && t.every((x) => x.trusted && x.on === 'press'), r.error || t);
        r = await run({ action: 'longpress', text: 'Press me' }); t = await touches();
        await check('a long press rests as long as asked', r.ok && t.some((x) => /touchend|touchcancel|contextmenu/.test(x.kind) && x.after > 400), r.error || t);
        await run({ action: 'goto', url: own });
        r = await run({ action: 'type', selector: '#email', value: 'ada@example.org' });
        await picture('keyboard');
        await check('typing: Android\'s own keyboard comes up, and the field holds what was typed', r.ok && r.keyboard?.shown && !r.fieldHolds && await value("document.getElementById('email').value") === 'ada@example.org', r.error || [r.keyboard, r.fieldHolds]);
        note(`Keyboard: ${r.keyboard?.line}`);
        r = await run({ action: 'back' });
        await check('the back button closes the keyboard first', r.gesture?.did === 'closed the keyboard' && !r.keyboard?.shown, r.error || r.gesture);
        r = await run({ action: 'tap', text: 'Show a message' });
        await check('a message of the page is seen, with its button', /Hello from the page/.test(r.question?.text || ''), r.error || r.question);
        r = await run({ action: 'answer', text: 'OK' });
        await check('its button closes it and the page goes on', r.ok && await said() === 'message closed', r.error);
        await run({ action: 'location', value: '48.8584,2.2945' });
        let q = await answerAll(await run({ action: 'tap', text: 'Where am I', waitMs: 1500 }), /^Allow this time|^Allow while|^While using|^Allow|^Yes|^OK/i);
        for (const line of q.asked) note(`Asked: ${line}`);
        for (let i = 0; i < 15 && !/^loca/.test(await said() || ''); i++) await run({ action: 'wait', ms: 700, shot: false });
        const where = await said() === 'located' ? await value("new Promise((ok) => navigator.geolocation.getCurrentPosition((p) => ok(p.coords.latitude + ',' + p.coords.longitude), (e) => ok(e.message), { timeout: 15000 }))") : await said();
        await check('the questions about the location are shown and answered, and the page learns the place', q.asked.length > 0 && /48\.8/.test(where), [q.asked, where]);
        r = await run({ action: 'tap', text: 'Send it' });
        await check('what the page tries to send is stopped before it leaves the phone', r.blockedWrites >= 1 && !sent.length && await said() === 'not sent', [r.blockedWrites, sent, r.error]);
        r = await run({ action: 'upload', files: ['files/names.csv'] });
        await check('a file sent with the step reaches the page', r.ok && /names\.csv/.test(await said()), r.error);
        await run({ action: 'evaluate', script: "const a = document.createElement('a'); a.href = '/list.csv'; a.textContent = 'Get the list'; a.style.cssText = 'display:block;padding:16px'; document.body.prepend(a);", shot: false });
        r = await run({ action: 'download', text: 'Get the list' });
        await check('a file: Chrome saves it on the phone and it comes back', r.ok && r.downloads?.[0]?.bytes === 8, r.error || [r.downloads, r.question]);
        r = await run({ action: 'network', value: 'offline' });
        const off = await value("fetch('/x').then(() => 'answered', () => 'failed').then((a) => a + ' ' + navigator.onLine)");
        await run({ action: 'network', value: 'online' });
        await check('aeroplane mode reaches the page and ends again', /false$/.test(off || '') && await value('navigator.onLine') === true, [r.error, off]);
        r = await run({ action: 'goto', url: `${own}?second` }); r = await run({ action: 'edgeswipe' });
        await check('Android\'s back gesture goes to the page before', r.gesture?.did === 'went to the page before' && r.url === own, r.error || r.gesture);
        r = await run({ action: 'longpress', text: 'Second page' }); note(`Long press on a link: ${r.gesture?.line}`);
        await check('a long press on a link opens Chrome\'s own menu, and its entries are read', (r.question?.buttons || []).some((b) => /new tab/i.test(b)), r.error || [r.gesture, r.question]);
        r = await run({ action: 'back' }); await check('back closes the menu', r.ok && !r.question && r.url === own, r.error || [r.url, r.question]);
        r = await run({ action: 'tap', text: 'Far down' });
        await check('something far down is brought into view and tapped', r.ok && await said() === 'low', r.error);
        await value('scrollTo(0, 0)'); r = await run({ action: 'swipe', direction: 'up' });
        const slid = r.layoutViewport?.[1]; r = await run({ action: 'tap', text: 'Far down' });
        await check('with Chrome\'s address bar slid away a finger still lands where it is meant', slid > 800 && r.ok && !r.note, [slid, r.error || r.note]);
        r = await run({ action: 'tour', max: 3 });
        await check('the page screen by screen', r.ok && r.files.filter((f) => /^tour/.test(f)).length > 1, r.error || r.files);
        r = await run({ action: 'fullpage' }); const zoomed = await run({ action: 'zoom', text: 'Far down' });
        await check('a picture of the whole page and a close one leave the phone\'s screen as it is', r.ok && zoomed.ok && await value('innerWidth + "x" + devicePixelRatio') === screenIs, r.error || zoomed.error || [screenIs, await value('innerWidth + "x" + devicePixelRatio')]);
        await run({ action: 'evaluate', script: "document.body.insertAdjacentHTML('afterbegin', '<a href=\"?second\" target=_blank style=\"padding:16px\">In a new tab</a>')", shot: false });
        r = await run({ action: 'tap', text: 'In a new tab', waitMs: 1500 });
        await check('a link that opens a new tab: the new one is in front, in the session as on the phone', r.ok && /\?second$/.test(r.url || '') && r.tabs?.open?.length !== 1, r.error || [r.url, r.tabs]);
        r = await run({ action: 'back' }); note(`Back in the new tab: ${r.gesture?.line}`); r = await run({ action: 'observe' });
        await check('back in a tab that a link opened closes it, and the page before is in front', r.ok && r.url === own, r.error || [r.url, r.tabs, r.question]);
        r = await run({ action: 'colors', value: 'dark' });
        await check('dark: the phone\'s own setting reaches the page', r.ok && r.conditions?.colours?.value === 'dark', r.error || r.live);
        await run({ action: 'colors', value: 'light' });
        r = await run({ action: 'motion', value: 'reduced' });
        await check('less motion: the phone\'s own setting reaches the page', r.ok && await value("matchMedia('(prefers-reduced-motion: reduce)').matches") === true, r.error || r.live);
        await run({ action: 'motion', value: 'normal' });
        r = await run({ action: 'orientation', value: 'landscape' });
        await check('the phone is turned on its side', r.ok && r.viewport?.[0] > r.viewport?.[1], r.error || r.viewport);
        await run({ action: 'scroll', to: 'top' }); await touches();
        r = await run({ action: 'tap', text: 'Press me' }); t = await touches(); await picture('landscape');
        await check('a tap lands where it should with the phone on its side', r.ok && !r.note && t.some((x) => x.kind === 'click' && x.on === 'press'), r.error || [r.note, t]);
        await run({ action: 'orientation', value: 'portrait' });
        r = await run({ action: 'pinch', direction: 'out' }); note(`Pinch: ${r.gesture?.line}`);
        await check('two fingers enlarge the page', r.ok && r.gesture?.scale[1] > 1.2, r.error || r.gesture);
        r = await run({ action: 'pinch', direction: 'reset' });
        await run({ action: 'scroll', to: 'top' });
        r = await run({ action: 'pull' }); note(`Pull: ${r.gesture?.line}`);
        await check('pulling at the top refreshes the page', r.ok && r.gesture?.reloaded, r.error || r.gesture);
        r = await run({ action: 'background', value: 3 });
        await check('Chrome goes to the background and comes back', r.ok && await value('document.visibilityState') === 'visible', r.error);
        r = await run({ action: 'textsize', value: 'larger' }); note(`Text size: ${r.live?.said?.join('; ')}`);
        await check('Android\'s larger text is set, and the page is there again', r.ok && r.url === own, r.error);
        await run({ action: 'textsize', value: 'normal' });
        // The phone's camera, on a public page that reads barcodes.
        const [scanner, button, code] = (process.env.CHECK_CAMERA || 'https://scanapp.org/|Use camera|4006381333931').split('|');
        r = await run({ action: 'camera', barcode: code, look: { far: 0.45, moving: true } });   // as far away as this page's scan frame wants it
        note(`Camera: ${r.ok ? (r.camera?.said || r.cameraSaid || []).toString() : r.error}`);
        r = await run({ action: 'goto', url: scanner });
        r = await run({ action: 'tap', text: button, waitMs: 1500 });
        q = await answerAll(r, /^Allow while|^While using|^Allow/i);
        for (const line of q.asked) note(`Asked: ${line}`);
        r = await run({ action: 'wait', ms: 1000, until: code, within: 40 });
        await picture('camera');
        if (!r.until?.met) note(`The camera, asked for once more: ${await value("navigator.mediaDevices.getUserMedia({ video: true }).then((s) => s.getTracks().map((t) => t.label + ' ' + JSON.stringify(t.getSettings())).join(), (e) => e.name + ': ' + e.message)")}`);
        note(`Barcode reader: ${r.conditions?.reader ? 'the stand-in was asked (Chrome\'s own found nothing)' : 'Chrome\'s own'}.`);
        await check('a public scanner page asks for the phone\'s camera and reads the barcode in front of it', q.asked.length > 0 && r.until?.met, r.error || [q.asked, r.untilError]);
        r = await run({ action: 'camera', barcode: '5901234123457', look: { far: 0.45 } });   // (tilted, it would stick out of this page's scan frame)
        r = await run({ action: 'reset' });
        if (await value(`!![...document.querySelectorAll('button')].find((b) => b.innerText.trim() === ${JSON.stringify(button)} && b.getClientRects().length)`)) await run({ action: 'tap', text: button });
        r = await run({ action: 'wait', ms: 500, until: '5901234123457', within: 40 });
        await check('another barcode put in front of the camera is read too', r.until?.met, r.error || r.untilError);
        r = await run({ action: 'device', name: 'small' });
        await check('another screen: a small phone', r.ok && /small/.test(r.conditions?.line || ''), r.error || r.conditions?.line);
        await picture('small');
      } catch (e) {
        check('the check ran to the end', false, String(e.message || e).split('\n')[0]);
      } finally {
        note(`Time for a step, picture included (middle value): ${Object.entries(times).filter(([k]) => /observe|tap|type|swipe/.test(k)).map(([k, v]) => `${k} ${(v.sort((a, b) => a - b)[v.length >> 1] / 1000).toFixed(1)} s`).join(', ')}.`);
        await s.close().catch(() => {}); pages.close();
      }
    },
  },
  {
    // Real Safari on the Mac itself (docs/mac.md), steered by Apple's own driver.
    id: 'mac-safari', name: 'Real Safari on a Mac: clicks, wheel, keys, dark mode, window sizes, tabs, nothing sent', where: 'mac', minutes: 10,
    async run(check, note, versions) {
      const http = await import('node:http'), out = path.join(OUT, 'mac-safari'), sent = [], t0 = Date.now();
      const pages = http.createServer((q, r) => {
        if (q.method === 'POST') { sent.push(q.url); r.end('ok'); return; }
        r.setHeader('content-type', 'text/html');
        r.end(q.url === '/early' ? '<!doctype html><title>Early</title><form id="f" method="post" action="/early-form"></form><script>f.submit()</script>'
          : `<!doctype html><title>Own</title><p id="said">Nothing yet</p><p><input id="name"></p><p><button onclick="fetch('/fetch',{method:'POST'}).then(()=>said.textContent='sent',()=>said.textContent='not sent')">Send it</button></p><form method="post" action="/form"><button>Send the form</button></form><p><a href="/two" target="_blank">New tab</a></p>`);
      });
      await new Promise((ok) => pages.listen(8767, '127.0.0.1', ok));
      let s;
      try { s = await startLocal({ url: PAGE, outDir: out, os: 'mac', device: 'desktop' }); }
      catch (e) { check('Safari opens a public page', false, String(e.message || e).split('\n')[0]); pages.close(); return; }
      let seq = 0;
      const run = (c) => s.execute({ ...c, seq: ++seq }), own = 'http://localhost:8767/', said = () => s.page().evaluate(() => document.getElementById('said').textContent);
      const picture = (name) => show(name, path.join(out, String(seq).padStart(4, '0'), 'shot.jpg'));
      try {
        let r = await run({ action: 'observe' });
        const c = r.conditions || {};
        note(`Started in ${Math.round((Date.now() - t0) / 1000)} s after the engine was installed (${r.startedIn}).`);
        note(`Conditions: ${c.line}`);
        versions['mac-safari'] = `${c.os?.value}, ${c.browser?.value}`;
        await picture('mac-public-page');
        check('Safari opens the public page, with its elements numbered', r.ok && /^https:/.test(r.url || '') && (r.elements || []).length > 5, r.error || r.url);
        check('the result carries a complete conditions stamp, all of it real', missing(c).length === 0 && c.allReal === true, `${c.line}; missing: ${missing(c).join(', ')}`);
        r = await run({ action: 'scroll', dy: 900 });
        check('the wheel moves the page', r.ok && r.scrollY > 300, r.error || `scrollY ${r.scrollY}`);
        r = await run({ action: 'colors', value: 'dark' });
        check('the Mac\'s own dark mode reaches the page', r.ok && /dark colours/.test(r.conditions?.line || ''), r.error || r.live);
        await run({ action: 'screen' }); await show('mac-dark-screen', path.join(out, String(seq).padStart(4, '0'), 'screen.jpg'));
        await run({ action: 'colors', value: 'light' });
        r = await run({ action: 'device', name: 'small' });
        check('a smaller window: the page is as wide as it', r.ok && r.layoutViewport?.[0] === 1024, r.error || r.layoutViewport);
        await run({ action: 'goto', url: own });
        r = await run({ action: 'type', selector: '#name', value: 'Ada' });
        check('typing: the field holds what was typed', r.ok && await s.page().evaluate(() => document.getElementById('name').value) === 'Ada', r.error);
        r = await run({ action: 'click', text: 'Send it' }); const first = await said();
        r = await run({ action: 'click', text: 'Send the form' });
        await run({ action: 'goto', url: `${own}early` });
        check('nothing a page tries to send gets out: by script, by a form, by a form sent while the page loads', !sent.length && first === 'not sent' && r.blockedWrites >= 2, `${sent.join()} ${first} ${r.blockedWrites}`);
        await run({ action: 'goto', url: own });
        r = await run({ action: 'click', text: 'New tab' });
        check('a tab the page opens is followed', /\/two$/.test(r.url || ''), r.error || r.url);
      } catch (e) {
        check('the check ran to the end', false, String(e.message || e).split('\n')[0]);
      } finally { await s.close().catch(() => {}); pages.close(); }
    },
  },
  {
    // Real iPhone Safari (docs/iphone.md), on GitHub's Macs only. CHECK_IOS picks the iOS; the default is the newest.
    id: 'iphone', name: 'Real iPhone Safari: taps, typing on its own keyboard, questions, back, turning, files', where: 'mac', minutes: 20,
    async run(check, note, versions) {
      const out = path.join(OUT, 'iphone'), sent = [];
      const http = await import('node:http');
      const opener = [], pages = http.createServer(async (q, r) => {
        if (q.method === 'POST') { sent.push(q.url); r.end('ok'); return; }
        if (q.url === '/list.zip') { r.setHeader('content-type', 'application/zip'); r.setHeader('content-disposition', 'attachment; filename="list.zip"'); r.end(Buffer.from('PK\u0005\u0006' + '\0'.repeat(18), 'latin1')); return; }
        r.setHeader('content-type', 'text/html');
        // A page that wants a group of windows of its own, and sends something to its own address as soon as it opens.
        if (q.url === '/opener') { opener.push(q.method); r.setHeader('Cross-Origin-Opener-Policy', 'same-origin'); r.end("<!doctype html><meta name=\"viewport\" content=\"width=device-width\"><title>Own</title><h1>Own windows</h1><script>fetch(location.href, { method: 'POST', body: 'x' }).catch(() => {})</script>"); return; }
        // A page like most: nothing on it listens for touches.
        if (q.url === '/plain') { r.end(`<!doctype html><meta name="viewport" content="width=device-width"><title>Plain</title><h1>Only words</h1><p id="said">Nothing yet</p><p><button onclick="said.textContent='clicked'">Click me</button></p><p><a href="http://127.0.0.1:8766/?elsewhere">Another site</a></p>`); return; }
        r.end(await fs.readFile(new URL('../ios/test-pages/phone.html', import.meta.url)));
      });
      await new Promise((ok) => pages.listen(8766, '127.0.0.1', ok));
      const own = 'http://localhost:8766/', t0 = Date.now();
      await fs.mkdir(path.join(out, 'sent'), { recursive: true });
      await fs.writeFile(path.join(out, 'sent', 'list.csv'), 'a,b\n1,2\n');
      let s;
      try { s = await startLocal({ url: PAGE.replace('//en.wiki', '//en.m.wiki'), outDir: out, filesDir: path.join(out, 'sent'), os: 'ios', device: 'iphone', ios: process.env.CHECK_IOS || undefined }); }
      catch (e) { check('an iPhone starts and Safari opens a public page', false, String(e.message || e).split('\n')[0]); pages.close(); return; }
      let seq = 0;
      // What the phone showed when a check failed, for the log: the last step that took a picture. The pages are public or our own.
      const say = check, shots = await import('node:fs');
      check = (what, ok, why) => {
        say(what, ok, why);
        if (ok || !process.env.SHOW_IMAGES) return;
        for (let n = seq; n > Math.max(0, seq - 4); n--) try { console.log(`BB-IMG failed-${n}\n${shots.readFileSync(path.join(out, String(n).padStart(4, '0'), 'shot.jpg')).toString('base64')}\nBB-IMG-END`); return; } catch { /* that step took none */ }
      };
      const times = {};
      const run = async (c) => { const r = await s.execute({ ...c, seq: ++seq }); (times[c.action] ||= []).push(r.ms); if (!r.ok) console.log(`  step ${seq} ${c.action}: ${r.error}`);
        if (r.ms > 15000) {   // what kept the Mac busy, for the log
          const { execFile } = await import('node:child_process');
          const top = await new Promise((ok) => execFile('ps', ['-Aceo', 'pcpu,comm', '-r'], { timeout: 10000 }, (e, o) => ok(e ? '' : String(o).split('\n').slice(1, 7).map((l) => l.trim()).join(', '))));
          console.log(`  step ${seq} ${c.action} took ${Math.round(r.ms / 1000)} s; busiest on the Mac: ${top}`);
        }
        return r; };
      const touches = async () => (await run({ action: 'evaluate', script: 'window.touches.splice(0)', shot: false })).value || [];
      const said = async () => (await run({ action: 'evaluate', script: "document.getElementById('said').textContent", shot: false })).value;
      // A phone that has just been switched on can take many seconds over what takes one later: looked at again until
      // what is waited for has happened, as a person would, for up to seconds.
      const lookUntil = async (r, seen, seconds = 30) => { for (const end = Date.now() + seconds * 1000; !seen(r) && Date.now() < end;) r = await run({ action: 'wait', ms: 1500 }); return r; };
      try {
        // A public page.
        let r = await run({ action: 'observe' });
        const c = r.conditions || {};
        note(`Started in ${Math.round((Date.now() - t0) / 1000)} s (${r.startedIn}).`);
        note(`Conditions: ${c.line}`);
        versions[`iphone ${c.os?.value?.split('.')[0]}`] = c.os?.value;
        check('real iPhone Safari opens the public page, with its elements numbered', r.ok && /^https:/.test(r.url || '') && (r.elements || []).length > 5, r.error || `${r.url}, ${(r.elements || []).length} elements${r.note ? `; ${r.note}` : ''}`);
        check('the stamp is complete: iOS, Safari and touches real, the phone Apple\'s simulator', missing(c).length === 0 && c.browser?.how === 'real' && c.device?.how === 'emulated', c.line);
        check('the look comes with the layout check in words', !!r.layout?.line, r.layoutError);
        r = await run({ action: 'swipe', direction: 'up' });
        check('a swipe moves the public page', r.ok && r.scrollY > 100, r.error || `scrollY ${r.scrollY}`);
        note(`After a swipe: ${r.bars || 'Safari\'s address bar stayed'}.`);
        // The test page, where what must happen is known.
        r = await run({ action: 'goto', url: own });
        await touches();
        r = await run({ action: 'tap', text: 'Press me', until: 'Pressed' });
        let t = await touches();
        check('a tap is a tap: touched, lifted within 250 ms, clicked, no menu', r.ok && r.until.met && t.map((x) => x.kind).join() === 'touchstart,touchend,click' && t.every((x) => x.trusted && x.on === 'press') && t[1].after < 250, r.error || JSON.stringify(t));
        r = await run({ action: 'longpress', text: 'Press me' });
        t = await touches();
        check('a long press rests as long as asked', r.ok && t.some((x) => x.kind === 'touchend' && x.after > 600), r.error || JSON.stringify(t));
        r = await run({ action: 'type', selector: '#email', value: 'ada@example.org' });
        check('typing: the iPhone\'s own keyboard comes up, and the field holds what was typed', r.ok && r.keyboard?.shown && r.keyboard.height > 150 && !r.typedAs, r.error || JSON.stringify([r.keyboard, r.typedAs]));
        note(`Keyboard: ${r.keyboard?.line}`);
        r = await run({ action: 'keyboard', value: 'hide' });
        check('the keyboard is put away', r.ok && !r.keyboard?.shown, r.error || r.keyboard?.line);
        r = await run({ action: 'tap', text: 'Show a message' });
        check('a message of the page is seen, with its button', r.question && /Hello from the page/.test(r.question.text), r.error || JSON.stringify(r.question));
        // A busy phone can miss the finger; the step says so, and it is answered once more.
        for (let i = 0; i < 4 && (!i || /Hello from the page/.test(r.question?.text)); i++) r = await run({ action: 'answer', text: r.question?.buttons?.[0] || 'Close' });
        check('its button closes it and the page goes on', r.ok && await said() === 'message closed', r.error);
        r = await run({ action: 'tap', text: 'Where am I', waitMs: 1500 });
        // Two questions: whether Safari may know the place, then whether this page may.
        let asked = 0;
        while (asked < 3) {
          r = await lookUntil(r, (x) => x.question, asked === 1 ? 15 : asked ? 3 : 30);
          if (!r.question) break;
          asked++;
          r = await run({ action: 'answer', text: r.question.buttons.find((b) => /^Allow Once|^Allow$|^Allow While/.test(b)) || 'Allow' });
        }
        check('the phone\'s own question about the location is shown and answered', r.ok && asked > 0 && !r.question, r.error || `${asked} questions`);
        r = await run({ action: 'tap', text: 'Send it' });
        check('what the page tries to send is stopped before it leaves the phone', r.notSent?.requests === 1 && !sent.length && await said() === 'not sent', JSON.stringify([r.notSent, sent]));
        // 127.0.0.1 and localhost are two sites to Safari, which gives another site a new page: its first request is
        // the form, and it must be stopped there too.
        const toOther = (what) => `const f = document.createElement('form'); f.method = '${what}'; f.action = 'http://127.0.0.1:8766/elsewhere'; document.body.append(f); setTimeout(() => f.submit(), 100);`;
        await run({ action: 'evaluate', script: toOther('post'), shot: false });
        r = await lookUntil(await run({ action: 'wait', ms: 2500 }), (x) => x.blockedWrites >= 2);
        check('a form sent to another site is stopped as well, and the window stays', r.ok && !sent.length && r.blockedWrites >= 2 && r.url === own, JSON.stringify([r.blockedWrites, r.url, sent, r.error]));
        // Safari zooms in to a field with small letters; a tap further down must still land on its target.
        await run({ action: 'evaluate', script: "const d = document.createElement('div'); d.innerHTML = '<input id=small style=\"font-size:11px;width:120px\" aria-label=Small><div style=\"height:500px\"></div><button onclick=\"document.getElementById(\\'said\\').textContent = \\'ordered\\'\">Order now</button>'; document.body.append(d);", shot: false });
        await run({ action: 'type', selector: '#small', value: 'ab' });
        r = await run({ action: 'tap', text: 'Order now' });
        check('with Safari zoomed in to a field, a tap further down lands on its target', r.ok && await said() === 'ordered', r.error || JSON.stringify([r.shownAt, r.tapped]));
        r = await run({ action: 'network', value: 'offline' });
        await run({ action: 'evaluate', script: toOther('get'), shot: false });
        r = await run({ action: 'wait', ms: 2500 });
        check('without a connection a link to another site does not load', !/elsewhere/.test(r.url || '') || !(await run({ action: 'evaluate', script: "!!document.getElementById('said')", shot: false })).value, r.url);
        await run({ action: 'network', value: 'online' });
        r = await run({ action: 'goto', url: own });
        await run({ action: 'evaluate', script: "const a = document.createElement('a'); a.href = '/list.zip'; a.textContent = 'Get the list'; a.style.cssText = 'display:block;padding:16px'; document.body.prepend(a);", shot: false });
        r = await run({ action: 'download', text: 'Get the list' });
        // The phone can take longer than a step waits to hand its first file over (6 to 40 s seen). The result then says
        // that the file comes with a later step, and that is held to it.
        if (r.ok && r.answered && r.downloads?.[0]?.name === 'list.zip' && r.downloads[0].state === 'still downloading') {
          console.log('  the file was still on its way after the step\'s 30 s; it has to come with the next one');
          r = await run({ action: 'wait', ms: 5000 });
        }
        check('a file: Safari\'s question is answered and the file comes back', r.ok && r.downloads?.[0]?.name === 'list.zip' && r.downloads[0].bytes === 22, r.error || JSON.stringify(r.downloads));
        r = await run({ action: 'upload', files: ['files/list.csv'] });
        check('a file sent with the step reaches the page', r.ok && await said() === 'got list.csv 8', r.error);
        r = await run({ action: 'network', value: 'offline' });
        const off = await run({ action: 'evaluate', script: "fetch('/x').then(() => 'answered', () => 'failed').then((a) => a + ' ' + navigator.onLine)", shot: false });
        await run({ action: 'network', value: 'online' });
        const on = await run({ action: 'evaluate', script: "fetch('/x').then(() => 'answered', () => 'failed').then((a) => a + ' ' + navigator.onLine)", shot: false });
        check('the connection is cut and comes back', off.value === 'failed false' && on.value === 'answered true', JSON.stringify([r.error, off.value, on.value]));
        r = await lookUntil(await run({ action: 'tap', text: 'Second page' }), (x) => /\?second/.test(x.url || ''));
        r = await run({ action: 'edgeswipe' });
        check('the swipe from the left edge goes back', r.ok && r.url === own && !/did nothing/.test(r.note || ''), `${r.error || ''} ${r.url} ${r.note || ''} ${r.gesture?.line}`);
        r = await run({ action: 'tap', text: 'Far down' });
        check('something far down is brought into view and tapped', r.ok && await said() === 'low', r.error);
        r = await run({ action: 'colors', value: 'dark' }); note(`Dark: ${r.live?.said?.join('; ')}`);
        if (r.ok) r = await lookUntil(r, (x) => x.conditions?.colours?.value === 'dark');   // what the result says to do when it is late
        check('dark: the phone\'s own setting reaches the page', r.ok && r.conditions?.colours?.value === 'dark', r.error || r.conditions?.line);
        r = await run({ action: 'orientation', value: 'landscape' });
        check('the phone is turned on its side', r.ok && r.viewport?.[0] > r.viewport?.[1], r.error || String(r.viewport));
        await run({ action: 'scroll', to: 'top' });
        await touches();
        r = await run({ action: 'tap', text: 'Press me' });
        t = await touches();
        check('a tap lands where it should with the phone on its side', r.ok && t.some((x) => x.kind === 'click' && x.on === 'press'), r.error || JSON.stringify(t));
        r = await run({ action: 'orientation', value: 'portrait' });
        await run({ action: 'goto', url: `${own}plain` });
        const plain = [];
        for (const text of ['Only words', 'Click me', 'Another site']) { r = await run({ action: 'tap', text }); plain.push([r.ok, r.error || r.note || '', text === 'Click me' ? await said() : '']); }
        r = await lookUntil(r, (x) => /127\.0\.0\.1.*\?elsewhere/.test(x.url || ''));
        check('on a page that does not listen for touches, a tap on a button and on a link to another site are known to have worked', plain.every((x) => x[0]) && plain[1][2] === 'clicked' && !plain[1][1] && !/no click|no sign/.test(plain[2][1]) && /\?elsewhere/.test(r.url || ''), JSON.stringify([plain, r.url]));
        console.log(`  a plain page: ${JSON.stringify(plain)}`);
        // Safari opens such a page in two goes. The second takes the first one's answer over: the site is asked once.
        r = await run({ action: 'goto', url: `${own}opener` }); await run({ action: 'wait', ms: 1500 });
        check('a page with windows of its own opens, its site is asked once, and what it sends at once to its own address is stopped', r.ok && /opener$/.test(r.url || '') && opener.join() === 'GET', `${r.error || r.url}; the site was asked: ${opener.join(', ')}`);
        r = await run({ action: 'goto', url: OWN_WINDOWS }); r = await run({ action: 'observe' });
        check('a public page with windows of its own opens (Cross-Origin-Opener-Policy)', r.ok && r.url === OWN_WINDOWS && (r.elements || []).length > 0, r.error || `${r.url}${r.note ? `; ${r.note}` : ''}`);
        await run({ action: 'goto', url: own });
        r = await run({ action: 'pinch', direction: 'out' });
        check('two fingers enlarge the page', r.ok && /shown at (1[2-9]|[2-9])\d+%/.test(r.gesture?.line || ''), r.error || r.gesture?.line);
        r = await run({ action: 'background', value: 3 });
        check('Safari goes to the background and comes back', r.ok, r.error);
        if (process.env.SHOW_IMAGES) for (const n of ['0001/shot.jpg']) { const b = await fs.readFile(path.join(out, n)).catch(() => null); if (b) console.log(`BB-IMG ${n}\n${b.toString('base64')}\nBB-IMG-END`); }
      } catch (e) {
        check('the check ran to the end', false, String(e.message || e).split('\n')[0]);
      } finally {
        note(`Time for a step, picture included (middle value): ${Object.entries(times).filter(([k]) => /observe|tap|type|swipe/.test(k)).map(([k, v]) => `${k} ${(v.sort((a, b) => a - b)[v.length >> 1] / 1000).toFixed(1)} s`).join(', ')}.`);
        await s.close().catch(() => {}); pages.close();
      }
    },
  },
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
  {
    // Mozilla Firefox, installed on the same machines (docs/windows.md): steered through WebDriver BiDi, not CDP.
    id: 'windows-firefox', name: 'Windows + Firefox on a public page', where: 'windows',
    async run(check, note, versions) {
      const out = path.join(OUT, 'windows-firefox'), t0 = Date.now();
      let s;
      try { s = await startLocal({ url: PAGE, outDir: out, os: 'windows', browser: 'firefox', device: 'desktop' }); }
      catch (e) { check('real Firefox opens the public page', false, String(e.message || e).split('\n')[0]); return; }
      let seq = 0;
      const run = (c) => s.execute({ ...c, seq: ++seq });
      try {
        let r = await run({ action: 'observe', screen: true });
        const c = r.conditions || {};
        note(`The page was open ${Math.round((Date.now() - t0) / 1000)} s after the engine was installed.`);
        note(`Conditions: ${c.line}`);
        versions.firefox = c.browser?.value;
        await show('firefox-screen', path.join(out, '0001', 'screen.jpg'));
        check('real Firefox opens the public page', r.ok && /Firefox/.test(c.browser?.value || '') && /^https:/.test(r.url || '') && (r.elements || []).length > 5, r.error || [r.url, c.browser?.value].join(' '));
        check('the result carries a complete conditions stamp, all of it real', missing(c).length === 0 && c.allReal === true, `${c.line}; missing: ${missing(c).join(', ')}`);
        r = await run({ action: 'scroll', to: 1200 });
        check('scrolling moves the page', r.ok && r.scrollY > 300, r.error || `scrollY ${r.scrollY}`);
        r = await run({ action: 'device', name: 'laptop' });
        check('125% display scale is set in Windows itself and Firefox follows', r.ok && r.conditions?.scale?.value === 125 && r.conditions.scale.how === 'real' && r.conditions.pixelRatio?.value === 1.25, r.error || r.conditions?.line);
        r = await run({ action: 'contrast', name: 'aquatic' });
        check('a Windows contrast theme reaches the page as forced colours', r.ok && /Aquatic/.test(r.conditions?.contrast?.value || '') && r.conditions.contrast.how === 'real', r.error || r.conditions?.line);
        r = await run({ action: 'theme', name: 'light' });
        r = await run({ action: 'print' });
        check('Firefox prints the page to PDF and the pages come back', r.ok && r.print?.pages >= 2 && (r.files || []).includes('print.pdf'), r.error || JSON.stringify(r.print?.pages));
      } catch (e) {
        check('the check ran to the end', false, String(e.message || e).split('\n')[0]);
      } finally { await s.close().catch(() => {}); }
    },
  },
  {
    // Signing in with values the engine is given as secrets (docs/signin.md), on public practice sign-in pages
    // whose name and password are published by the sites themselves for this purpose.
    id: 'signin', name: 'Signing in by name on a public practice site, nothing leaking', where: 'windows',
    async run(check, note) {
      const SITES = [
        { url: 'https://the-internet.herokuapp.com/login', host: 'the-internet.herokuapp.com', user: 'tomsmith', pass: 'SuperSecretPassword!', after: /\/secure/ },
        { url: 'https://practicetestautomation.com/practice-test-login/', host: 'practicetestautomation.com', user: 'student', pass: 'Password123', after: /logged-in-successfully/ },
      ];
      const out = path.join(OUT, 'signin');
      let s = null, site = null, why = '';
      for (const cand of SITES) {
        try {
          s = await startLocal({ url: cand.url, outDir: out, os: 'windows', device: 'desktop', secrets: { values: { DEMO_USER: cand.user, DEMO_PASS: cand.pass }, sites: { DEMO: [cand.host] } } });
          site = cand; break;
        } catch (e) { why += `${cand.host}: ${String(e.message || e).split('\n')[0]}; `; s = null; }
      }
      if (!s) { check('a public practice sign-in page opens', false, why); return; }
      note(`Site: ${site.url}`);
      let seq = 0;
      const run = (c) => s.execute({ ...c, seq: ++seq });
      const dirOf = (n) => path.join(out, String(n).padStart(4, '0'));
      try {
        let r = await run({ action: 'type', selector: 'input[type=password]', value: 'plain-text-password' });
        check('plain text is refused in the password field', !r.ok && /secret/i.test(r.error || ''), r.error);
        r = await run({ action: 'signin', name: 'DEMO', submit: 0 });
        check('both values are typed from secrets', r.ok && r.signin?.steps?.length === 2, r.error || JSON.stringify(r.signin));
        await show('signin-typed', path.join(dirOf(seq), 'shot.jpg'));
        const dots = await s.page().evaluate(() => [...document.querySelectorAll('input[data-bridge-secret]')].every((el) => el.type === 'password' || getComputedStyle(el).webkitTextSecurity === 'disc'));
        check('both fields are drawn as dots', dots === true);
        r = await run({ action: 'screen' });
        await show('signin-typed-screen', path.join(dirOf(seq), 'screen.jpg'));
        r = await run({ action: 'signin', name: 'DEMO' });
        check('the form is sent and the site lets us in', r.ok && site.after.test(s.page().url()) && r.signin?.passwordFieldStillShown === false, r.error || `${s.page().url()} ${JSON.stringify(r.signin)}`);
        await show('signin-done', path.join(dirOf(seq), 'shot.jpg'));
        r = await run({ action: 'evaluate', script: 'document.cookie' });
        check('once signed in, a script from a command is refused', !r.ok && /secret has been typed/.test(r.error || ''), r.error);
        await fs.writeFile(path.join(dirOf(seq), 'text.md'), await s.pageText());
        r = await run({ action: 'observe' });
        // Everything written is searched for both values.
        const found = [];
        const needles = [site.user, site.pass].flatMap((v) => [v, encodeURIComponent(v), Buffer.from(v).toString('base64')]).map((v) => Buffer.from(v));
        let files = 0;
        const walk = async (d) => { for (const e of await fs.readdir(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) await walk(p); else { files++; const b = await fs.readFile(p); if (needles.some((n) => b.includes(n))) found.push(path.relative(out, p)); } } };
        await walk(out);
        check(`none of the ${files} result files contains the name or the password`, files > 8 && found.length === 0, found.join(', '));
      } catch (e) {
        check('the check ran to the end', false, String(e.message || e).split('\n')[0]);
      } finally { await s.close().catch(() => {}); }
    },
  },
];

// The private channel (docs/relay.md): the whole path on this machine, then the deployed relay if this repository has one.
// (One run of the self-test serves both items below.)
let relaySelfTest = null;
const relayChecks = async () => {
  const { execFile } = await import('node:child_process');
  relaySelfTest = relaySelfTest || new Promise((resolve) => execFile(process.execPath, ['selftest-relay.mjs'], { cwd: path.dirname(fileURLToPath(import.meta.url)), maxBuffer: 16 * 1024 * 1024, timeout: 900000 }, (err, stdout, stderr) => resolve(String(stdout) + String(stderr))));
  const out = await relaySelfTest;
  // [section heading, PASS|FAIL, what was checked]
  const rows = [];
  let section = '';
  for (const line of out.split('\n')) {
    const m = /^  (PASS|FAIL)  (.+)$/.exec(line);
    if (m) rows.push([section, m[1], m[2]]); else if (/^\S/.test(line)) section = line.trim();
  }
  return { out, rows };
};
const KEYED = /^(Session passes|A key per session|A session with a key of its own)/;
ITEMS.push({
  id: 'private-channel', name: 'Private channel: sessions through the relay, nothing public', where: 'any',
  run: async (check, note) => {
    const { out, rows } = await relayChecks();
    const results = rows.filter((r) => !KEYED.test(r[0]));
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

// A key per session (docs/relay.md): a client with no relay key, such as an AI chat.
ITEMS.push({
  id: 'session-key', name: 'A key per session: a private session for a client that holds no relay key; its pass ends with the session', where: 'any',
  run: async (check, note) => {
    const { out, rows } = await relayChecks();
    const results = rows.filter((r) => KEYED.test(r[0]));
    const failed = results.filter((m) => m[1] === 'FAIL');
    check(`the key agreement (against RFC 7748 and Node's own X25519), passes, and a whole session with a key of its own on this runner (${results.length} checks)`, results.length >= 45 && !failed.length, failed.map((m) => m[2]).join('; ') || out.trim().split('\n').slice(-3).join(' | '));
    if (!process.env.BRIDGE_RELAY) { note('This repository has no BRIDGE_RELAY secret, so no deployed relay was checked.'); return; }
    const { parseRelay, newKeyPair, sessionOffer, acceptOffer } = await import('./channel.mjs');
    try {
      // Both ends of the agreement run here; the deployed relay is the part under test.
      const id = `p${Date.now().toString(16).padStart(16, '0')}`, mine = newKeyPair();
      const machine = sessionOffer(parseRelay(process.env.BRIDGE_RELAY), id, mine.public.toString('hex'), { lifeSeconds: 300 });
      const client = acceptOffer(mine, id, machine.offer);
      const refusal = async (run) => { try { await run(); return ''; } catch (e) { return String(e.message || e); } };
      const before = await refusal(() => client.link.receive(0));
      check('the deployed relay refuses a session\'s pass while no machine serves the session', /no machine is serving/.test(before), before || 'it was let in');
      await machine.link.serve();
      const t0 = Date.now();
      const waiting = machine.link.receive(20);
      await client.link.send({ t: 'check', text: 'with a pass' });
      const got = await waiting;
      await machine.link.send({ t: 'check', text: 'and back' });
      const back = await client.link.receive(10);
      note(`Deployed relay: a sealed message crossed with a session pass, and its answer came back, in ${Date.now() - t0} ms.`);
      check('with the pass, a sealed message crosses the deployed relay and the answer comes back', got[0]?.header.text === 'with a pass' && back[0]?.header.text === 'and back');
      await machine.link.shut();
      const after = await refusal(() => client.link.receive(0));
      check('after the session is closed, the deployed relay refuses its pass', /has been closed|no machine is serving/.test(after), after || 'it was still let in');
    } catch (e) { check('the deployed relay knows session passes', false, String(e.message || e).split('\n')[0]); }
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
// Before/after comparison (docs/compare.md): the known differences on this machine, then two published versions
// of one public page.
ITEMS.push({
  id: 'before-after', name: 'Before/after comparison: what changed between two versions, in words and marked on the pictures', where: 'any',
  run: async (check, note) => {
    const { execFile } = await import('node:child_process');
    const out = await new Promise((resolve) => execFile(process.execPath, ['selftest-compare.mjs'], { cwd: path.dirname(fileURLToPath(import.meta.url)), maxBuffer: 16 * 1024 * 1024, timeout: 420000 }, (err, stdout, stderr) => resolve(`${stdout}\n${stderr}`)));
    const results = [...out.matchAll(/^(PASS|FAIL)  (.+)$/gm)];
    const failed = results.filter((m) => m[1] === 'FAIL');
    check(`two versions of a test page with known differences (${results.length} checks)`, results.length > 25 && !failed.length, failed.map((m) => m[2]).join('; ') || out.trim().split('\n').slice(-3).join(' | '));
    // Two versions of the same public page, each at an address of its own that stays as it is.
    const { runCompareJob } = await import('./compare-run.mjs');
    const dir = path.join(OUT, 'before-after');
    const [before, after] = (process.env.CHECK_VERSIONS || 'https://docs.python.org/3.12/library/secrets.html,https://docs.python.org/3.13/library/secrets.html').split(',');
    await runCompareJob({ compare: { before, after }, devices: ['desktop'], ...(here === 'windows' ? { os: 'windows' } : {}) }, { outDir: dir, label: 'weekly' });
    const m = JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8').catch(() => '{}'));
    const v = (m.variants || [])[0] || {};
    check('two versions of a public page are compared', m.status === 'ok' && v.status === 'ok', m.error || v.error || m.status);
    if (v.status !== 'ok') return;
    const r = JSON.parse(await fs.readFile(path.join(dir, v.dir, 'changes.json'), 'utf8'));
    note(`Public page: ${before} against ${after}: ${v.changes} change(s) listed, ${v.notCounted} not counted. Conditions: ${r.conditions.line}`);
    check('both were taken under the same conditions, stamped in full', missing(r.conditions).length === 0 && !r.limits.some((l) => /NOT taken under the same/.test(l)), r.conditions.line);
    check('the newer version number is among the changes, in words', r.changes.some((c) => /3\.13/.test(c.line)), r.changes.slice(0, 4).map((c) => c.line).join(' | '));
    const marked = await fs.stat(path.join(dir, v.dir, 'after-marked.jpg')).then((st) => st.size, () => 0);
    check('the changes are marked on the picture, with a close-up of each', marked > 20000 && (await fs.readdir(path.join(dir, v.dir, 'changes')).catch(() => [])).length > 0, `after-marked.jpg ${marked} bytes`);
    await show('before-after', path.join(dir, v.dir, 'after-marked.jpg'));
  },
});
// Files in and out (docs/files.md): the known cases on this machine, then a public page that offers a file to
// download and a public page that takes a file (it is read inside the browser there and sent nowhere).
ITEMS.push({
  id: 'files', name: 'Files in and out: a page\'s downloads are returned, a file is put into a page', where: 'any',
  run: async (check, note) => {
    const { execFile } = await import('node:child_process');
    const dirHere = path.dirname(fileURLToPath(import.meta.url));
    const out = await new Promise((resolve) => execFile(process.execPath, ['selftest-files.mjs'], { cwd: dirHere, maxBuffer: 16 * 1024 * 1024, timeout: 420000 }, (err, stdout, stderr) => resolve(`${stdout}\n${stderr}`)));
    const results = [...out.matchAll(/^(PASS|FAIL)  (.+)$/gm)];
    const failed = results.filter((m) => m[1] === 'FAIL');
    check(`downloads and uploads on a test page with known files (${results.length} checks)`, results.length > 40 && !failed.length, failed.map((m) => m[2]).join('; ') || out.trim().split('\n').slice(-3).join(' | '));
    for (const m of out.matchAll(/^NOTE  (.+)$/gm)) note(m[1]);

    // The page, what to click on the way (here: the newest release), and last the link that is a file.
    const [downPage, ...downPath] = (process.env.CHECK_DOWNLOAD || 'https://www.iana.org/time-zones|a[href*="/time-zones/releases/"]|a[href*="tzdata"][href$=".tar.gz"]').split('|');
    const downLink = downPath.pop();
    const [upPage, upField, upSign] = (process.env.CHECK_UPLOAD || 'https://mozilla.github.io/pdf.js/web/viewer.html|#fileInput|sample.pdf').split('|');
    const dir = path.join(OUT, 'files');
    let s;
    try { s = await startLocal({ url: downPage, outDir: dir, filesDir: path.join(dirHere, 'test-pages', 'files'), device: 'desktop', ...(here === 'windows' ? { os: 'windows' } : {}) }); }
    catch (e) { check('the public page with a file to download opens', false, String(e.message || e).split('\n')[0]); return; }
    let seq = 0;
    const run = (c) => s.execute({ ...c, seq: ++seq });
    try {
      let r;
      for (const sel of downPath) await run({ action: 'click', selector: sel, waitMs: 1500 });
      r = await run({ action: 'download', selector: downLink, wait: 60 });
      const d = (r.downloads || [])[0] || {};
      const size = d.file ? await fs.stat(path.join(dir, String(seq).padStart(4, '0'), d.file)).then((st) => st.size, () => 0) : 0;
      note(`Public download: ${downPage}: ${d.name || 'nothing'}${d.bytes ? ` (${d.bytes} bytes, ${d.type})` : ''}. Conditions: ${r.conditions?.line}`);
      check('a file offered by a public page is downloaded and returned whole', r.ok && size > 1000 && size === d.bytes && /^[0-9a-f]{64}$/.test(d.sha256 || ''), r.error || JSON.stringify(r.downloads));
      check('...and described by what its bytes are', !!d.type && !/^(empty file|binary data)$/.test(d.type), d.type);
      r = await run({ action: 'goto', url: upPage });
      r = await run({ action: 'upload', selector: upField, files: ['files/sample.pdf'] });
      await run({ action: 'wait', ms: 2500 });
      r = { ...await run({ action: 'observe' }), upload: r.upload, uploadError: r.error };
      note(`Public upload: ${upPage}: ${r.upload ? `${r.upload.how}, into ${r.upload.into}` : r.uploadError}; the page is now titled "${r.title}"`);
      check('a file is put into a public page, which then shows it', !!r.upload && r.upload.received?.[0]?.name === 'sample.pdf' && (r.title || '').includes(upSign), r.uploadError || `title: ${r.title}`);
      await show('files', path.join(dir, String(seq).padStart(4, '0'), 'shot.jpg'));
    } catch (e) {
      check('the check ran to the end', false, String(e.message || e).split('\n')[0]);
    } finally { await s.close().catch(() => {}); }

    // Signed in on a public practice site (its name and password are published on the page itself): what the site
    // then gives is the account's, so public results describe it and only private results carry it.
    const [inPage, inUser, inPass] = (process.env.CHECK_SIGNED || 'https://the-internet.herokuapp.com/login|tomsmith|SuperSecretPassword!').split('|');
    for (const channel of ['git', 'relay']) {
      const sdir = path.join(OUT, `files-signed-${channel}`);
      try { s = await startLocal({ url: inPage, outDir: sdir, device: 'desktop', channel, ...(here === 'windows' ? { os: 'windows' } : {}), secrets: { values: { DEMO_USER: inUser, DEMO_PASS: inPass }, sites: { DEMO: [new URL(inPage).hostname] } } }); }
      catch (e) { check('the public practice sign-in page opens', false, String(e.message || e).split('\n')[0]); return; }
      seq = 0;
      try {
        let r = await run({ action: 'signin', name: 'DEMO' });
        const signedIn = r.ok && r.signin?.passwordFieldStillShown === false;
        // A file of the site's own that the signed-in page uses, whichever it is.
        const file = await s.page().evaluate(() => [...document.querySelectorAll('link[rel=stylesheet][href], script[src], img[src]')].map((e) => e.href || e.src).find((u) => u.startsWith(location.origin + '/')));
        r = await run({ action: 'download', url: file });
        const d = (r.downloads || [])[0] || {};
        const written = [];
        const walk = async (dd) => { for (const e of await fs.readdir(dd, { withFileTypes: true })) { const p = path.join(dd, e.name); if (e.isDirectory()) await walk(p); else written.push(p); } };
        await walk(sdir);
        const kept = written.filter((f) => /[\\/]downloads[\\/]/.test(f));
        if (channel === 'git') {
          note(`Signed in at ${inPage}, public results: ${d.name} (${d.bytes} bytes, ${d.type}) was described and not published.`);
          check('signed in with public results: a download is described, with its checksum, and not published', signedIn && r.ok && d.bytes > 0 && /^[0-9a-f]{64}$/.test(d.sha256 || '') && !d.file && /--private/.test(d.notReturned || '') && kept.length === 0, r.error || JSON.stringify(r.downloads || r.signin));
        } else {
          check('signed in with private results: the same download is returned', signedIn && r.ok && !!d.file && kept.length === 1 && (await fs.stat(kept[0])).size === d.bytes, r.error || JSON.stringify(r.downloads || r.signin));
        }
        const needles = [inUser, inPass].map((v) => Buffer.from(v));
        const leaks = [];
        for (const f of written) { const b = await fs.readFile(f); if (needles.some((n) => b.includes(n))) leaks.push(path.relative(sdir, f)); }
        check(`...and neither the name nor the password is in any of the ${written.length} files written`, written.length > 2 && leaks.length === 0, leaks.join(', '));
      } catch (e) {
        check('the signed-in check ran to the end', false, String(e.message || e).split('\n')[0]);
      } finally { await s.close().catch(() => {}); }
    }
  },
});
ITEMS.push({
  id: 'health', name: 'Page health: errors, load time and an accessibility scan with every result', where: 'any',
  run: async (check, note) => {
    const { execFile } = await import('node:child_process');
    const dirHere = path.dirname(fileURLToPath(import.meta.url));
    const out = await new Promise((resolve) => execFile(process.execPath, ['selftest-health.mjs'], { cwd: dirHere, maxBuffer: 16 * 1024 * 1024, timeout: 420000 }, (err, stdout, stderr) => resolve(`${stdout}\n${stderr}`)));
    const results = [...out.matchAll(/^(PASS|FAIL)  (.+)$/gm)];
    const failed = results.filter((m) => m[1] === 'FAIL');
    check(`errors, load and accessibility on a test site with known faults (${results.length} checks)`, results.length > 35 && !failed.length, failed.map((m) => m[2]).join('; ') || out.trim().split('\n').slice(-3).join(' | '));

    // Public pages: one that is fine, a practice page with a script error, one with missing pictures, and the W3C's
    // own demonstration of an inaccessible page.
    const [fine, scriptError, missing, inaccessible] = (process.env.CHECK_HEALTH || 'https://example.com/|https://the-internet.herokuapp.com/javascript_error|https://the-internet.herokuapp.com/broken_images|https://www.w3.org/WAI/demos/bad/before/home.html').split('|');
    const dir = path.join(OUT, 'health');
    let s;
    try { s = await startLocal({ url: fine, outDir: dir, device: 'desktop', health: true, ...(here === 'windows' ? { os: 'windows' } : {}) }); }
    catch (e) { check('the public page opens', false, String(e.message || e).split('\n')[0]); return; }
    let seq = 0;
    const run = (c) => s.execute({ ...c, seq: ++seq });
    try {
      let r = await run({ action: 'observe' });
      let h = r.health || {};
      note(`${fine}: ${h.line}. Conditions: ${r.conditions?.line}`);
      check('a public page that is fine: no errors, and a load time from the browser\'s own record', r.ok && !h.counts && h.load?.loadMs > 0 && h.load.firstByteMs > 0 && h.load.requests >= 1, r.error || r.healthError || JSON.stringify(h).slice(0, 400));
      r = await run({ action: 'goto', url: scriptError });
      h = r.health || {};
      note(`${scriptError}: ${h.line}${h.pageErrors?.[0] ? ` ("${h.pageErrors[0].text}")` : ''}`);
      check('a public page with a script error: the error is reported with its text', r.ok && h.counts?.pageErrors >= 1 && !!h.pageErrors[0].text, r.error || r.healthError || JSON.stringify(h).slice(0, 400));
      r = await run({ action: 'goto', url: missing });
      h = r.health || {};
      note(`${missing}: ${h.line}`);
      check('a public page with missing pictures: each is an HTTP error with its address', r.ok && h.counts?.httpErrors >= 2 && h.httpErrors.every((e) => e.status >= 400 && /^https?:/.test(e.url)), r.error || r.healthError || JSON.stringify(h).slice(0, 400));
      r = await run({ action: 'goto', url: inaccessible });
      h = r.health || {};
      const a = h.accessibility || {};
      note(`${inaccessible}: ${h.line}`);
      check('a public page made to be inaccessible: the scan finds broken rules, the worst first, each with where', r.ok && a.rulesBroken >= 3 && (a.byImpact?.critical || a.byImpact?.serious) && a.rules?.[0]?.examples?.length > 0 && a.scanned === 'this step', r.error || r.healthError || JSON.stringify(a).slice(0, 400));
      await show('health', path.join(dir, String(seq).padStart(4, '0'), 'shot.jpg'));
    } catch (e) {
      check('the check ran to the end', false, String(e.message || e).split('\n')[0]);
    } finally { await s.close().catch(() => {}); }
  },
});
ITEMS.push({
  id: 'layout', name: 'Layout check with every look, in words; tour, zoom by place, until', where: 'any',
  run: async (check, note) => {
    const { execFile } = await import('node:child_process');
    const dirHere = path.dirname(fileURLToPath(import.meta.url));
    const out = await new Promise((resolve) => execFile(process.execPath, ['selftest-layout.mjs'], { cwd: dirHere, maxBuffer: 16 * 1024 * 1024, timeout: 420000 }, (err, stdout, stderr) => resolve(`${stdout}\n${stderr}`)));
    const results = [...out.matchAll(/^(PASS|FAIL)  (.+)$/gm)];
    const failed = results.filter((m) => m[1] === 'FAIL');
    check(`layout faults on test pages where they are known in advance (${results.length} checks)`, results.length >= (here === 'windows' ? 6 : 35) && !failed.length, failed.map((m) => m[2]).join('; ') || out.trim().split('\n').slice(-3).join(' | '));

    // Public pages: the W3C's demonstration of a badly made page (built for a desktop screen, so on a phone it is
    // wider than the screen and its text and links are small), and a practice page that shows words 5 s after a tap.
    const [bad, waits] = (process.env.CHECK_LAYOUT || 'https://www.w3.org/WAI/demos/bad/before/home.html|https://the-internet.herokuapp.com/dynamic_loading/2').split('|');
    const dir = path.join(OUT, 'layout');
    let s;
    try { s = await startLocal({ url: bad, outDir: dir, ...(here === 'windows' ? { os: 'windows', device: 'desktop' } : { device: 'mobile', detail: 'device' }) }); }
    catch (e) { check('the public page opens', false, String(e.message || e).split('\n')[0]); return; }
    let seq = 0;
    const run = (c) => s.execute({ ...c, seq: ++seq });
    try {
      let r = await run({ action: 'observe' });
      const lay = r.layout || {};
      note(`${bad}: ${lay.line}. Conditions: ${r.conditions?.line}`);
      for (const e of (lay.issues || []).slice(0, 4)) note(`  ${e.words}`);
      check('a public page made badly: the look comes with layout faults in words, each with what and where', r.ok && lay.found >= 1 && lay.issues.every((e) => e.words && e.box?.length === 4) && lay.ms < 3000, r.error || r.layoutError || JSON.stringify(lay).slice(0, 400));
      await show('layout', path.join(dir, String(seq).padStart(4, '0'), 'shot.jpg'));
      r = await run({ action: 'tour' });
      note(`tour: ${r.tour?.note}; ${r.layout?.line}`);
      check('tour: the whole public page, a picture for every screenful, in one step', r.ok && r.tour?.screens >= 1 && r.files.filter((f) => /^tour\//.test(f)).length === r.tour.screens && r.layout?.found >= 1, r.error || JSON.stringify(r.tour));
      r = await run({ action: 'zoom', clip: { x: 0, y: 0, width: 200, height: 100 } });
      check('zoom by place: a part of the window comes back as its own picture', r.ok && r.files.includes('zoom.jpg'), r.error);
      r = await run({ action: 'goto', url: waits });
      const t0 = Date.now();
      r = await run({ action: 'tap', text: 'Start', until: 'Hello World!', within: 20 });
      note(`${waits}: tap "Start" until "Hello World!": ${r.until?.met ? `there after ${(r.until.afterMs / 1000).toFixed(1)} s` : r.error}`);
      check('until: a tap on a public page goes on when the awaited words appear (about 5 s there), not after a fixed wait', r.ok && r.until?.met === true && !r.until.alreadyThere && Date.now() - t0 < 19000, r.error || JSON.stringify(r.until));
      r = await run({ action: 'wait', ms: 100, until: 'Goodbye', within: 2 });
      check('...and words that never come are reported as not having come', r.ok === false && r.until?.met === false && /did not appear within 2 s/.test(r.error || ''), JSON.stringify({ u: r.until, e: r.error }));
    } catch (e) {
      check('the check ran to the end', false, String(e.message || e).split('\n')[0]);
    } finally { await s.close().catch(() => {}); }
  },
});
ITEMS.push({
  id: 'between', name: 'Nothing missed between steps: what came and went, with a picture of each', where: 'any',
  run: async (check, note) => {
    const { execFile } = await import('node:child_process');
    const dirHere = path.dirname(fileURLToPath(import.meta.url));
    const out = await new Promise((resolve) => execFile(process.execPath, ['selftest-between.mjs'], { cwd: dirHere, maxBuffer: 16 * 1024 * 1024, timeout: 420000 }, (err, stdout, stderr) => resolve(`${stdout}\n${stderr}`)));
    const results = [...out.matchAll(/^(PASS|FAIL)  (.+)$/gm)];
    const failed = results.filter((m) => m[1] === 'FAIL');
    check(`toasts, spinners, texts shown only in between and layout jumps on test pages where they are known in advance (${results.length} checks)`, results.length >= 18 && !failed.length, failed.map((m) => m[2]).join('; ') || out.trim().split('\n').slice(-3).join(' | '));

    // A public practice page that shows "Loading..." for about 5 s after a tap, then "Hello World!".
    const [waits, start, loading, done] = (process.env.CHECK_BETWEEN || 'https://the-internet.herokuapp.com/dynamic_loading/2|Start|Loading|Hello World!').split('|');
    const dir = path.join(OUT, 'between');
    let s;
    try { s = await startLocal({ url: waits, outDir: dir, ...(here === 'windows' ? { os: 'windows', device: 'desktop' } : { device: 'mobile' }) }); }
    catch (e) { check('the public page opens', false, String(e.message || e).split('\n')[0]); return; }
    let seq = 0;
    const run = (c) => s.execute({ ...c, seq: ++seq });
    const has = (r, kind) => (r.between?.events || []).find((e) => e.kind === kind && e.text.includes(loading));
    try {
      await run({ action: 'observe' });
      // One step that ends when the awaited words are there: the loading sign came and went inside it.
      let r = await run({ action: 'tap', text: start, until: done, within: 20 });
      const inside = has(r, 'came-and-went');
      note(`${waits}: tap "${start}" until "${done}": ${r.between?.line || 'nothing reported'}. Conditions: ${r.conditions?.line}`);
      for (const e of r.between?.events || []) note(`  ${e.words}`);
      check('a loading sign on a public page that came and went within one step is reported, with how long it was there', r.ok && !!inside && inside.shownMs > 1500 && inside.shownMs < 15000, r.error || r.betweenError || JSON.stringify(r.between));
      const pic = inside?.picture ? await fs.readFile(path.join(dir, String(seq).padStart(4, '0'), inside.picture)).catch(() => null) : null;
      check('...with a picture of it, taken while it was there', !!pic && pic.length > 2000, inside?.noPicture || 'no picture');
      if (inside?.picture) await show('between', path.join(dir, String(seq).padStart(4, '0'), inside.picture));
      // Two steps: the loading sign is in the first picture and goes by itself before the second.
      await run({ action: 'goto', url: waits });
      await run({ action: 'tap', text: start });
      await new Promise((ok) => setTimeout(ok, 7000));
      r = await run({ action: 'observe' });
      const went = has(r, 'went');
      for (const e of r.between?.events || []) note(`  ${e.words}`);
      check('...and when it is in one picture and has gone by itself before the next, that is reported too', r.ok && !!went && went.byItself === true && went.shownMs > 1500, r.error || r.betweenError || JSON.stringify(r.between));
    } catch (e) {
      check('the check ran to the end', false, String(e.message || e).split('\n')[0]);
    } finally { await s.close().catch(() => {}); }
  },
});
ITEMS.push({
  id: 'camera', name: 'A camera for pages that ask for one: a made barcode read by a public scanner page; a page denied the camera', where: 'any',
  run: async (check, note) => {
    const { execFile } = await import('node:child_process');
    const dirHere = path.dirname(fileURLToPath(import.meta.url));
    const out = await new Promise((resolve) => execFile(process.execPath, ['selftest-camera.mjs'], { cwd: dirHere, maxBuffer: 16 * 1024 * 1024, timeout: 420000 }, (err, stdout, stderr) => resolve(`${stdout}\n${stderr}`)));
    const results = [...out.matchAll(/^(PASS|FAIL)  (.+)$/gm)];
    const failed = results.filter((m) => m[1] === 'FAIL');
    check(`the stand-in camera on a test page that reads what it films (${results.length} checks)`, results.length >= 36 && !failed.length, failed.map((m) => m[2]).join('; ') || out.trim().split('\n').slice(-3).join(' | '));

    // A public scanner page: it asks for the camera (at once, or when its button is tapped), shows what the camera
    // sees, and shows the number it has read. The person's answer is left open at first, so that the number can
    // only come from the reading. The code is held with the slight movement of a hand: this page was seen not
    // to read one that lies perfectly still in the middle (another public scanner read that at once).
    const [scanner, button, code] = (process.env.CHECK_CAMERA || 'https://scanapp.org/|Use camera|4006381333931').split('|');
    // What a page says to a person whose camera is denied. Its exact words are the site's own and change (this one's did).
    const refused = /camera[^.!\n]{0,40}\b(unavailable|blocked|denied|not allowed|refused|disabled)\b/i;
    const dir = path.join(OUT, 'camera');
    let s;
    try { s = await startLocal({ url: scanner, outDir: dir, camera: { answer: 'ask', barcode: code, look: { moving: true } }, ...(here === 'windows' ? { os: 'windows', device: 'desktop' } : { device: 'mobile' }) }); }
    catch (e) { check('the public scanner page opens', false, String(e.message || e).split('\n')[0]); return; }
    let seq = 0;
    const run = (c) => s.execute({ ...c, seq: ++seq });
    try {
      let r = await run({ action: 'observe' });
      note(`${scanner}. Conditions: ${r.conditions?.line}`);
      if (button) r = await run({ action: 'tap', text: button });   // not there where the page asks by itself
      note(`before the answer: ${r.camera?.line || 'the page has not asked for the camera'}`);
      r = await run({ action: 'camera', answer: 'allow', until: code, within: 25 });
      note(`camera allow until "${code}": ${r.until?.met ? `read after ${(r.until.afterMs / 1000).toFixed(1)} s` : r.error || r.untilError}`);
      note(`camera: ${r.camera?.line}`);
      for (const d of r.camera?.did || []) note(`  ${d}`);
      check('a public scanner page reads the barcode that the camera shows', r.ok && r.until?.met === true && !r.until.alreadyThere && (r.camera?.did || []).some((d) => /^it got /.test(d)), r.error || JSON.stringify({ u: r.until, cam: r.camera }));
      await show('camera', path.join(dir, String(seq).padStart(4, '0'), 'shot.jpg'));
      // The same page, denied the camera: it films nothing, and says so to the person.
      r = await run({ action: 'camera', answer: 'deny' });
      for (const d of r.camera?.did || []) note(`  ${d}`);
      r = await run({ action: 'goto', url: scanner });
      let said = null;
      for (const end = Date.now() + 15000; r.ok && !said && Date.now() < end; await new Promise((ok) => setTimeout(ok, 500))) {
        said = String((await run({ action: 'evaluate', script: 'document.body.innerText' })).value || '').match(refused);
      }
      await run({ action: 'observe' });
      const now = await run({ action: 'camera' });
      note(`denied: ${now.camera?.line}; the page says: ${said ? `"${said[0]}"` : 'nothing of it'}`);
      check('the same page, denied the camera, films nothing and tells the person', r.ok && !!said && now.ok && now.camera?.filming?.length === 0 && /camera denied/.test(now.conditions?.line || ''), r.error || JSON.stringify({ said: said && said[0], now: now.camera }));
      await show('camera-denied', path.join(dir, String(seq - 1).padStart(4, '0'), 'shot.jpg'));
    } catch (e) {
      check('the check ran to the end', false, String(e.message || e).split('\n')[0]);
    } finally { await s.close().catch(() => {}); }
  },
});
ITEMS.push({
  id: 'live', name: 'Conditions changed mid-session: the connection cut, slowed and restored; a phone turned on its side; dark colours; larger text; a slow processor', where: 'any',
  run: async (check, note) => {
    const { execFile } = await import('node:child_process');
    const dirHere = path.dirname(fileURLToPath(import.meta.url));
    const out = await new Promise((resolve) => execFile(process.execPath, ['selftest-live.mjs'], { cwd: dirHere, maxBuffer: 16 * 1024 * 1024, timeout: 420000 }, (err, stdout, stderr) => resolve(`${stdout}\n${stderr}`)));
    const results = [...out.matchAll(/^(PASS|FAIL)  (.+)$/gm)];
    const failed = results.filter((m) => m[1] === 'FAIL');
    check(`each condition on a test page that reports what it is told (${results.length} checks)`, results.length >= (here === 'windows' ? 16 : 20) && !failed.length, failed.map((m) => m[2]).join('; ') || out.trim().split('\n').slice(-3).join(' | '));

    // A public page that follows the system's colours (a documentation page), on a phone.
    const url = process.env.CHECK_LIVE || 'https://developer.mozilla.org/en-US/docs/Web/CSS/@media/prefers-color-scheme';
    const dir = path.join(OUT, 'live');
    let s;
    try { s = await startLocal({ url, outDir: dir, ...(here === 'windows' ? { os: 'windows', device: 'desktop' } : { device: 'mobile' }) }); }
    catch (e) { check('the public page opens', false, String(e.message || e).split('\n')[0]); return; }
    let seq = 0;
    const run = (c) => s.execute({ ...c, seq: ++seq });
    const page = () => s.page().evaluate(() => {
      const lum = (el) => { const m = /rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?/.exec(getComputedStyle(el).backgroundColor); return !m || m[4] === '0' ? null : Math.round(0.2126 * m[1] + 0.7152 * m[2] + 0.0722 * m[3]); };
      return { online: navigator.onLine, w: innerWidth, h: innerHeight, dark: matchMedia('(prefers-color-scheme: dark)').matches, light: lum(document.body) ?? lum(document.documentElement) ?? 255 };
    });
    try {
      let r = await run({ action: 'observe' });
      note(`${url}. Conditions: ${r.conditions?.line}`);
      const first = await page();
      await show('live-start', path.join(dir, String(seq).padStart(4, '0'), 'shot.jpg'));
      if (here !== 'windows') {
        r = await run({ action: 'colors', value: 'dark' });
        let p = await page();
        note(`colors dark: ${r.live?.said?.[0]}; the page's background went from brightness ${first.light} to ${p.light} (of 255)`);
        check('colors dark: a public page that follows the system turns dark, and the stamp says dark', r.ok && p.dark && p.light < 90 && first.light > 160 && /dark colours/.test(r.conditions?.line || ''), JSON.stringify({ first, p, e: r.error }));
        await show('live-dark', path.join(dir, String(seq).padStart(4, '0'), 'shot.jpg'));
        r = await run({ action: 'orientation', value: 'landscape' });
        p = await page();
        note(`orientation landscape: ${r.live?.said?.[0]}; layout: ${r.layout?.line || 'not looked at'}`);
        check('orientation landscape: the phone on its side, window 734x343, said in the stamp', r.ok && p.w === 734 && p.h === 343 && /orientation landscape/.test(r.conditions?.line || ''), JSON.stringify({ p, e: r.error }));
        await show('live-landscape', path.join(dir, String(seq).padStart(4, '0'), 'shot.jpg'));
        await run({ action: 'orientation', value: 'portrait' });
        await run({ action: 'colors', value: 'light' });
        // The text size of the phone's browser: the text of a public page twice as large, the window as wide as before.
        const text = () => s.page().evaluate(() => { const el = [...document.querySelectorAll('main p, article p, p')].find((x) => x.textContent.trim().length > 40 && x.getBoundingClientRect().width > 0); return { px: el ? parseFloat(getComputedStyle(el).fontSize) : 0, w: innerWidth, wide: document.documentElement.scrollWidth }; });
        const t0 = await text();
        r = await run({ action: 'textsize', value: 'largest' });
        const t1 = await text();
        note(`textsize largest: ${r.live?.said?.[0] || r.error}; a paragraph went from ${t0.px} px to ${t1.px} px, the window stayed ${t1.w} px wide; layout: ${r.layout?.line || 'not looked at'}`);
        check('textsize largest: the text of a public page is twice as large, the window as wide as before, said in the stamp as approximate', r.ok && t0.px > 0 && Math.abs(t1.px - t0.px * 2) < 1 && t1.w === t0.w && /text size 200% \(approximate\)/.test(r.conditions?.line || ''), JSON.stringify({ t0, t1, e: r.error, line: r.conditions?.line }));
        await show('live-textsize', path.join(dir, String(seq).padStart(4, '0'), 'shot.jpg'));
        r = await run({ action: 'textsize', value: 'normal' });
        check('textsize normal: back to the size before', r.ok && (await text()).px === t0.px && !/text size/.test(r.conditions?.line || ''), JSON.stringify({ t: await text(), e: r.error }));
      }
      r = await run({ action: 'network', value: 'offline' });
      let p = await page();
      const gone = await run({ action: 'goto', url });
      note(`network offline: the page is told online=${p.online}; opening the page again: ${gone.error}`);
      check('network offline: the page is told, a page load fails and says why in words, and the stamp says offline', r.ok && p.online === false && gone.ok === false && /The connection is cut \(network offline\)/.test(gone.error || '') && /network offline/.test(gone.conditions?.line || r.conditions?.line || ''), JSON.stringify({ p, e: gone.error, line: gone.conditions?.line }));
      await show('live-offline', path.join(dir, String(seq).padStart(4, '0'), 'shot.jpg'));
      r = await run({ action: 'network', value: 'online' });
      let t0 = Date.now();
      const back = await run({ action: 'goto', url });
      const fastMs = Date.now() - t0;
      p = await page();
      check('network online: the same page loads again', r.ok && back.ok && p.online === true && !/network/.test(back.conditions?.line || ''), JSON.stringify({ p, e: back.error }));
      r = await run({ action: 'network', value: 'slow' });
      if (!r.ok) note(`network slow: ${r.error}`);   // WebKit and Firefox: said, not done
      else {
        t0 = Date.now();
        const slow = await run({ action: 'goto', url });
        const slowMs = Date.now() - t0;
        note(`loading the page: ${(fastMs / 1000).toFixed(1)} s on the machine's own connection, ${(slowMs / 1000).toFixed(1)} s on "network slow"${slow.ok ? '' : ` (${slow.error})`}`);
        check('network slow: the same page takes clearly longer to load, and the stamp says so', r.ok && slowMs > fastMs + 2000 && /network slow/.test(slow.conditions?.line || r.conditions?.line || ''), JSON.stringify({ fastMs, slowMs, e: slow.error }));
        await run({ action: 'network', value: 'online' });
      }
    } catch (e) {
      check('the check ran to the end', false, String(e.message || e).split('\n')[0]);
    } finally { await s.close().catch(() => {}); }
  },
});
ITEMS.push({
  id: 'keyboard', name: 'The on-screen keyboard at phone sizes: the space it takes, which keyboard a field brings up, what it covers', where: 'linux',
  run: async (check, note) => {
    const { execFile } = await import('node:child_process');
    const dirHere = path.dirname(fileURLToPath(import.meta.url));
    const out = await new Promise((resolve) => execFile(process.execPath, ['selftest-keyboard.mjs'], { cwd: dirHere, maxBuffer: 16 * 1024 * 1024, timeout: 420000 }, (err, stdout, stderr) => resolve(`${stdout}\n${stderr}`)));
    const results = [...out.matchAll(/^(PASS|FAIL)  (.+)$/gm)];
    const failed = results.filter((m) => m[1] === 'FAIL');
    check(`the keyboard stand-in on test pages (${results.length} checks)`, results.length >= 30 && !failed.length, failed.map((m) => m[2]).join('; ') || out.trim().split('\n').slice(-3).join(' | '));

    // A public page with a number field: on an iPhone it brings up the numbers page, on Android the number pad.
    const [url, field] = (process.env.CHECK_KEYBOARD || 'https://the-internet.herokuapp.com/inputs|input[type=number]').split('|');
    const dir = path.join(OUT, 'keyboard');
    let s;
    try { s = await startLocal({ url, outDir: dir, device: 'mobile' }); }
    catch (e) { check('the public page opens', false, String(e.message || e).split('\n')[0]); return; }
    let seq = 0;
    const run = (c) => s.execute({ ...c, seq: ++seq });
    try {
      let r = await run({ action: 'observe' });
      note(`${url}. Conditions: ${r.conditions?.line}`);
      r = await run({ action: 'tap', selector: field });
      note(`tap the field: ${r.keyboard?.line || r.error}`);
      for (const n of r.keyboard?.notes || []) note(`  ${n}`);
      check('tapping a number field on a public page brings up the keyboard an iPhone shows for it, drawn in the picture and said in the stamp', r.ok && r.keyboard?.shown === true && r.keyboard.kind === 'numbers and punctuation' && r.keyboard.box[3] === 336 && /on-screen keyboard: numbers and punctuation, a stand-in drawing/.test(r.conditions?.line || ''), JSON.stringify(r.keyboard || r.error));
      await show('keyboard-iphone', path.join(dir, String(seq).padStart(4, '0'), 'shot.jpg'));
      r = await run({ action: 'keyboard', value: 'hide' });
      check('keyboard hide closes it', r.ok && r.keyboard?.shown === false && !/keyboard/.test(r.conditions?.line || ''), JSON.stringify(r.keyboard || r.error));
      await run({ action: 'device', name: 'android' });
      r = await run({ action: 'tap', selector: field });
      note(`on an Android phone: ${r.keyboard?.line || r.error}`);
      check('the same field on an Android phone brings up the number pad', r.ok && r.keyboard?.shown === true && r.keyboard.kind === 'number pad with a decimal point', JSON.stringify(r.keyboard || r.error));
      await show('keyboard-android', path.join(dir, String(seq).padStart(4, '0'), 'shot.jpg'));
    } catch (e) {
      check('the check ran to the end', false, String(e.message || e).split('\n')[0]);
    } finally { await s.close().catch(() => {}); }
  },
});
ITEMS.push({
  id: 'prompts', name: 'The phone\'s own prompts: location, notifications and the share sheet held open until answered; vibration reported', where: 'linux',
  run: async (check, note) => {
    const { execFile } = await import('node:child_process');
    const dirHere = path.dirname(fileURLToPath(import.meta.url));
    const out = await new Promise((resolve) => execFile(process.execPath, ['selftest-prompts.mjs'], { cwd: dirHere, maxBuffer: 16 * 1024 * 1024, timeout: 420000 }, (err, stdout, stderr) => resolve(`${stdout}\n${stderr}`)));
    const results = [...out.matchAll(/^(PASS|FAIL)  (.+)$/gm)];
    const failed = results.filter((m) => m[1] === 'FAIL');
    check(`prompts on test pages (${results.length} checks)`, results.length >= 40 && !failed.length, failed.map((m) => m[2]).join('; ') || out.trim().split('\n').slice(-3).join(' | '));

    // A public page that asks for the location when a button is tapped, on an Android phone.
    const [url, button] = (process.env.CHECK_LOCATION || 'https://the-internet.herokuapp.com/geolocation|button').split('|');
    const dir = path.join(OUT, 'prompts');
    let s;
    try { s = await startLocal({ url, outDir: dir, device: 'android' }); }
    catch (e) { check('the public page opens', false, String(e.message || e).split('\n')[0]); return; }
    let seq = 0;
    const run = (c) => s.execute({ ...c, seq: ++seq });
    const text = () => s.page().evaluate(() => document.body.innerText);
    try {
      let r = await run({ action: 'observe' });
      note(`${url}. Conditions: ${r.conditions?.line}`);
      check('before the page asks, nothing is said of prompts', r.ok && !r.prompts, JSON.stringify(r.prompts || r.error));
      r = await run({ action: 'tap', selector: button });
      note(`tap: ${r.prompts?.line || r.error}`);
      for (const d of r.prompts?.did || []) note(`  ${d}`);
      check('a public page asks for the location after a tap: the question is held open, drawn, and in the stamp', r.ok && r.prompts?.open?.includes('location') && /wants to use your device's location/.test(r.prompts.line) && /location prompt open/.test(r.conditions?.line || '') && (await s.page().evaluate(() => !!document.getElementById('__bridge_prompt'))), JSON.stringify(r.prompts || r.error));
      await show('prompts-location', path.join(dir, String(seq).padStart(4, '0'), 'shot.jpg'));
      r = await run({ action: 'location', value: '48.8584,2.2945' });
      note(`location 48.8584,2.2945: ${r.prompts?.line || r.error}`);
      await new Promise((ok) => setTimeout(ok, 600));
      const after = await text();
      check('answered with a place: the page shows that place', r.ok && /48\.8584/.test(after) && /2\.2945/.test(after) && /location allowed at 48\.8584, 2\.2945/.test(r.conditions?.line || ''), after.replace(/\s+/g, ' ').slice(0, 300));
    } catch (e) {
      check('the check ran to the end', false, String(e.message || e).split('\n')[0]);
    } finally { await s.close().catch(() => {}); }

    // A public page with a share button, on an iPhone: the sheet, what it was given, and the page told that it went through.
    const [shareUrl, shareButton, done] = (process.env.CHECK_SHARE || 'https://mdn.github.io/dom-examples/web-share/|button|shared successfully').split('|');
    try { s = await startLocal({ url: shareUrl, outDir: path.join(OUT, 'prompts-share'), device: 'mobile' }); }
    catch (e) { check('the public page with a share button opens', false, String(e.message || e).split('\n')[0]); return; }
    seq = 0;
    try {
      let r = await run({ action: 'tap', selector: shareButton });
      note(`${shareUrl}, tap the share button: ${r.prompts?.line || r.error}`);
      check('a public page opens the share sheet: the result says what it gave the sheet', r.ok && r.prompts?.open?.includes('share') && /the share sheet is open \((title|text|address) /.test(r.prompts.line), JSON.stringify(r.prompts || r.error));
      await show('prompts-share', path.join(OUT, 'prompts-share', String(seq).padStart(4, '0'), 'shot.jpg'));
      r = await run({ action: 'share', value: 'done' });
      await new Promise((ok) => setTimeout(ok, 400));
      const after = await text();
      check('share done: the page says that it was shared', r.ok && after.includes(done), after.replace(/\s+/g, ' ').slice(0, 300));
    } catch (e) {
      check('the share check ran to the end', false, String(e.message || e).split('\n')[0]);
    } finally { await s.close().catch(() => {}); }
  },
});
// What a start costs before the browser opens. The browser's system packages (fonts above all) come from the
// Actions cache; only the first start on a new runner image asks Ubuntu's package mirror, which was once so slow
// for one machine (17 minutes) that the session was dead before its machine joined.
function installReport(told) {
  const m = /^(cache|mirror) (\d+)$/.exec(String(told || '').trim());
  if (!m) return { ok: null, line: 'not told by this job (run outside GitHub\'s machines)' };
  const from = m[1], s = Number(m[2]);
  const where = from === 'cache' ? 'from the cache, the package mirror was not asked' : 'fetched from Ubuntu\'s package mirror and kept for the next start (the first start on a new runner image)';
  return { ok: s <= 180, from, seconds: s, line: `the browser and its system packages were ready after ${s} s: ${where}` };
}
ITEMS.push({
  id: 'install', name: 'Before a start: the browser and its system packages, and how long they took', where: 'linux',
  run: async (check, note) => {
    const r = installReport(process.env.BRIDGE_BROWSER_INSTALL);
    note(r.line);
    if (r.ok === null) {
      // On GitHub's machines the install step always tells; not told there means that it no longer does.
      const there = !!process.env.GITHUB_ACTIONS;
      check(there ? 'the install step says where the packages came from' : 'outside GitHub\'s machines there is nothing to measure', !there, 'BRIDGE_BROWSER_INSTALL is not set');
      return;
    }
    check(`ready within 3 minutes (${r.seconds} s, ${r.from === 'cache' ? 'from the cache' : 'from the mirror'})`, r.ok,
      `${r.seconds} s: a session start waits this long before its browser opens; the client gives a start 5 minutes`);
  },
});
ITEMS.push({
  id: 'guide', name: 'The command guide: every command written in it is one the client accepts, and each of its steps is carried out on a public page', where: 'linux',
  minutes: 12,   // 75 steps on a public page: 5 to 7 minutes on GitHub's machine
  run: async (check, note) => {
    const { execFile } = await import('node:child_process');
    const client = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'client');
    const out = await new Promise((resolve) => execFile('python3', ['-m', 'unittest', '-v', 'test_bridge.DocsCommands'], { cwd: client, maxBuffer: 4 * 1024 * 1024, timeout: 120000 }, (err, stdout, stderr) => resolve(`${stdout}\n${stderr}`)));
    const ran = Number((/Ran (\d+) tests?/.exec(out) || [])[1] || 0);
    for (const m of out.matchAll(/^(test_\w+) .*\.\.\. (\w+)$/gm)) note(`${m[1].replace(/^test_/, '').replace(/_/g, ' ')}: ${m[2]}`);
    check(`the guide's commands against the client (${ran} tests)`, ran >= 4 && /\nOK\b/.test(out), out.trim().split('\n').slice(-6).join(' | '));

    // Every step written in the guide, carried out on a public page in one phone session. A guide whose commands
    // are still accepted but no longer do anything would pass the test above.
    const py = [
      'import sys, re, json, argparse, shlex',
      "sys.path.insert(0, '.')",
      'import bridge',
      "text = open('../docs/guide.md', encoding='utf-8').read()",
      "sec = text.split('<!-- steps -->')[1].split('<!-- /steps -->')[0]",
      "skip = {'dim', 'glare', 'tilted', 'curved', 'damaged', 'moving', '--installed'}",
      'out = []',
      "for code in re.findall(r'`([^`]+)`', sec):",
      '    if code in skip: continue',
      '    a = argparse.Namespace(json=None, submit=False, css_file=None, css=None, html_file=None, no_shot=False)',
      "    out.append({'step': code, 'cmd': bridge.build_command(shlex.split(code), a)})",
      "back = {k: bridge.build_command(shlex.split(v), argparse.Namespace(json=None, submit=False, css_file=None, css=None, html_file=None, no_shot=False)) for k, v in {'cpu': 'cpu 1', 'network': 'network online'}.items()}",
      "print(json.dumps({'steps': out, 'back': back}))",
    ].join('\n');
    const listed = await new Promise((resolve) => execFile('python3', ['-c', py], { cwd: client, maxBuffer: 4 * 1024 * 1024, timeout: 60000 }, (err, stdout, stderr) => resolve(err ? { error: String(stderr || err.message).trim().split('\n').pop() } : stdout)));
    let steps = [], back = {};
    try { ({ steps, back } = JSON.parse(listed)); } catch { check("the guide's steps are read from docs/guide.md", false, listed.error || String(listed).slice(0, 200)); return; }
    const url = process.env.CHECK_GUIDE || 'https://en.m.wikipedia.org/wiki/Barcode';
    const dir = path.join(OUT, 'guide');
    let s;
    try { s = await startLocal({ url, outDir: dir, device: 'mobile' }); }
    catch (e) { check('the public page opens', false, String(e.message || e).split('\n')[0]); return; }
    // A step of the guide is an example: on this page there may be nothing that reads "Add to basket", element 3 may
    // be no text field, and this session has no secrets and runs no installed app. Such a step is refused in words
    // that say so; anything else is a step that broke.
    const wants = [
      [/^Nothing to be seen on the page reads|is not a text field|not in the current map|Target not visible|is in front of it, so a finger cannot reach it|is on the page but cannot be seen/, 'this page has no such thing'],
      [/^No secret named/, 'this session has no secrets'],
      [/does not run an installed web app/, 'this session runs no installed app'],
    ];
    let seq = 0, done = 0;
    // No picture with each step: this is about whether the step is carried out, and it keeps the item short.
    const run = (c) => s.execute({ shot: false, ...c, seq: ++seq });
    const refused = [], broken = [], took = [];
    const here = () => { try { return s.page().url().split('#')[0]; } catch { return ''; } };
    try {
      for (const { step, cmd } of steps) {
        if (here() !== url.split('#')[0]) await run({ action: 'goto', url }).catch(() => {});
        if (/"ref":/.test(JSON.stringify(cmd))) await run({ action: 'observe' }).catch(() => {});   // numbers come from the last observe
        let r;
        const began = Date.now();
        try { r = await run(cmd); } catch (e) { r = { ok: false, error: `threw: ${String(e.message || e).split('\n')[0]}` }; }
        took.push([Date.now() - began, step]);
        // A slow processor or a poor connection is put back at once: left on, every step after it is slow too, and
        // the item ran close to the time an item is given.
        const undo = back[cmd.action];
        if (undo && JSON.stringify(undo) !== JSON.stringify(cmd)) await run(undo).catch(() => {});
        if (r.ok) { done++; continue; }
        const why = wants.find(([re]) => re.test(r.error || ''));
        (why ? refused : broken).push(`\`${step}\`: ${why ? `${why[1]} ("${String(r.error).slice(0, 110)}")` : r.error}`);
      }
    } catch (e) { broken.push(`the run stopped: ${String(e.message || e).split('\n')[0]}`); } finally { await s.close().catch(() => {}); }
    note(`${url}: ${done} of the guide's ${steps.length} steps carried out; ${refused.length} refused for want of what the example needs`);
    for (const x of refused) note(`  refused, as it should be: ${x}`);
    note(`  the slowest steps: ${took.sort((x, y) => y[0] - x[0]).slice(0, 5).map(([ms, st]) => `\`${st}\` ${(ms / 1000).toFixed(1)} s`).join(', ')}`);
    for (const x of broken) note(`  BROKEN: ${x}`);
    check(`every step written in the guide is carried out on a public page, or refused only for want of what its example needs (${done} carried out, ${refused.length} refused)`, !broken.length && done >= 50, broken.join('; ') || `only ${done} carried out`);
  },
});
ITEMS.push({
  id: 'target', name: 'Which thing a step means: words behind something are not tapped, and the result names what was', where: 'linux',
  run: async (check, note) => {
    const { execFile } = await import('node:child_process');
    const dirHere = path.dirname(fileURLToPath(import.meta.url));
    const out = await new Promise((resolve) => execFile(process.execPath, ['selftest-target.mjs'], { cwd: dirHere, maxBuffer: 16 * 1024 * 1024, timeout: 420000 }, (err, stdout, stderr) => resolve(`${stdout}\n${stderr}`)));
    const results = [...out.matchAll(/^(PASS|FAIL)  (.+)$/gm)];
    const failed = results.filter((m) => m[1] === 'FAIL');
    check(`on test pages (${results.length} checks)`, results.length >= 40 && !failed.length, failed.map((m) => m[2]).join('; ') || out.trim().split('\n').slice(-3).join(' | '));

    // A public page with a search that opens over the article: the article's words are still on the page, behind it.
    const [url, opener] = (process.env.CHECK_TARGET || 'https://en.m.wikipedia.org/wiki/Barcode|Search').split('|');
    const dir = path.join(OUT, 'target');
    let s;
    try { s = await startLocal({ url, outDir: dir, device: 'mobile' }); }
    catch (e) { check('the public page opens', false, String(e.message || e).split('\n')[0]); return; }
    let seq = 0;
    const run = (c) => s.execute({ shot: false, ...c, seq: ++seq });
    try {
      // Words of the article that are on the screen now and stand there once: the search that opens over them
      // suggests other pages, whose names may hold the heading's words. (No such link: the heading.)
      const behind = (await s.page().evaluate(() => {
        const all = document.body.innerText;
        const links = [...document.querySelectorAll('p a')].filter((a) => { const r = a.getBoundingClientRect(); return r.width && r.top >= 0 && r.bottom <= innerHeight; }).map((a) => a.innerText.trim());
        const once = links.filter((t) => t.length > 7 && all.split(t).length === 2).sort((a, b) => b.length - a.length)[0];
        return once || (document.querySelector('h1') || {}).innerText || '';
      }).catch(() => '')).trim().slice(0, 40);
      let r = await run({ action: 'tap', text: opener });
      note(`${url}, tap "${opener}": ${r.ok ? `tapped: ${r.tapped}` : r.error}`);
      check('a tap by words on a public page says what it tapped', r.ok && String(r.tapped || '').toLowerCase().includes(`"${opener.toLowerCase()}"`), JSON.stringify([r.ok, r.error, r.tapped]));
      const before = s.page().url();
      r = await run({ action: 'tap', text: behind });
      note(`with that open, tap "${behind}" (words of the page, now behind it): ${r.ok ? `tapped: ${r.tapped}` : r.error}`);
      check('words that are behind what opened are not tapped, and the result says what is in front',
        !!behind && !r.ok && /is in front of it|cannot be seen/.test(r.error || '') && s.page().url() === before, JSON.stringify([behind, r.ok, r.error, r.tapped, s.page().url()]));
    } catch (e) {
      check('the check ran to the end', false, String(e.message || e).split('\n')[0]);
    } finally { await s.close().catch(() => {}); }
  },
});
ITEMS.push({
  id: 'tabs', name: 'Several tabs in one session, and the page\'s clock (jump ahead, through midnight, sleep and wake)', where: 'linux',
  run: async (check, note) => {
    const { execFile } = await import('node:child_process');
    const dirHere = path.dirname(fileURLToPath(import.meta.url));
    for (const [file, least, what] of [['selftest-tabs.mjs', 18, 'tabs'], ['selftest-clock.mjs', 15, 'the clock']]) {
      const out = await new Promise((resolve) => execFile(process.execPath, [file], { cwd: dirHere, maxBuffer: 16 * 1024 * 1024, timeout: 420000 }, (err, stdout, stderr) => resolve(`${stdout}\n${stderr}`)));
      const results = [...out.matchAll(/^(PASS|FAIL)  (.+)$/gm)];
      const failed = results.filter((m) => m[1] === 'FAIL');
      check(`${what} on test pages (${results.length} checks)`, results.length >= least && !failed.length, failed.map((m) => m[2]).join('; ') || out.trim().split('\n').slice(-3).join(' | '));
    }

    // A public page with a link that opens a new window, and the clock on it.
    const [url, link, title] = (process.env.CHECK_TABS || 'https://the-internet.herokuapp.com/windows|a[href="/windows/new"]|New Window').split('|');
    const dir = path.join(OUT, 'tabs');
    let s;
    try { s = await startLocal({ url, outDir: dir, device: 'desktop' }); }
    catch (e) { check('the public page opens', false, String(e.message || e).split('\n')[0]); return; }
    let seq = 0;
    const run = (c) => s.execute({ ...c, seq: ++seq });
    try {
      let r = await run({ action: 'click', selector: link });
      note(`${url}, click ${link}: ${r.tabs?.line || r.error}`);
      for (const d of r.tabs?.did || []) note(`  ${d}`);
      check('a public page opens a new window: it is in front, and the result says so', r.ok && r.tabs?.open === 2 && r.tabs.list[1].front && (r.title || '').includes(title) && r.tabs.did.some((d) => /a new tab opened \(tab 2\) and is in front now/.test(d)), JSON.stringify(r.tabs || r.error).slice(0, 600));
      if (r.ok) await show('tabs', path.join(dir, String(seq).padStart(4, '0'), 'shot.jpg'));
      r = await run({ action: 'tab', value: '1' });
      check('tab 1: the first page is in front again', r.ok && r.tabs?.list[0].front && r.url.startsWith(url.split('?')[0]), JSON.stringify(r.tabs || r.error || `nothing about tabs in the result; the picture shows "${r.title}"`).slice(0, 400));
      r = await run({ action: 'clock', value: 'set', to: '2031-12-31T23:59:00' });
      note(`clock set: ${r.clock?.line || r.error}`);
      r = await run({ action: 'clock', value: 'midnight' });
      note(`clock midnight: ${r.clock?.line || r.error}. Conditions: ${r.conditions?.line}`);
      const year = await s.page().evaluate(() => new Date().getFullYear());
      check('the clock on a public page: through midnight into the new year, and in the stamp', r.ok && /^through midnight: Wed 31 Dec 2031 23:59:5\d → Thu 1 Jan 2032 00:00:0\d/.test(r.clock.line) && year === 2032 && /the page's clock .* ahead \(emulated\)/.test(r.conditions?.line || ''), JSON.stringify(r.clock || r.error).slice(0, 400));
    } catch (e) {
      check('the tabs and clock check ran to the end', false, String(e.message || e).split('\n')[0]);
    } finally { await s.close().catch(() => {}); }
  },
});
ITEMS.push({
  id: 'matrix', name: 'One page on several devices side by side, and what an older iPhone lacks', where: 'linux',
  run: async (check, note) => {
    const { execFile } = await import('node:child_process');
    const dirHere = path.dirname(fileURLToPath(import.meta.url));
    const out = await new Promise((resolve) => execFile(process.execPath, ['selftest-matrix.mjs'], { cwd: dirHere, maxBuffer: 16 * 1024 * 1024, timeout: 420000 }, (err, stdout, stderr) => resolve(`${stdout}\n${stderr}`)));
    const results = [...out.matchAll(/^(PASS|FAIL)  (.+)$/gm)];
    const failed = results.filter((m) => m[1] === 'FAIL');
    check(`the matrix on a test page (${results.length} checks)`, results.length >= 12 && !failed.length, failed.map((m) => m[2]).join('; ') || out.trim().split('\n').slice(-3).join(' | '));

    // A public page on the four devices.
    const url = process.env.CHECK_MATRIX || 'https://en.wikipedia.org/wiki/Barcode';
    const dir = path.join(OUT, 'matrix');
    let s;
    try { s = await startLocal({ url, outDir: dir, device: 'mobile' }); }
    catch (e) { check('the public page opens', false, String(e.message || e).split('\n')[0]); return; }
    try {
      const t0 = Date.now();
      const r = await s.execute({ action: 'matrix', seq: 1 });
      const m = r.matrix || {};
      note(`${url}: ${m.line || r.error} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
      for (const d of m.devices || []) note(`  ${d.device}: ${d.layout}${d.overflow ? `; ${d.overflow} px wider than the screen` : ''}`);
      for (const d of m.differences || []) note(`  differs: ${d}`);
      if (m.olderIos) note(`  ${m.olderIos.line}`);
      check('a public page on four devices: one picture with all of them, and a layout check for each', r.ok && (m.devices || []).length === 4 && r.files[0] === 'matrix.jpg' && m.devices.every((d) => typeof d.layout === 'string') && m.differences.length > 0, JSON.stringify(m.devices || r.error).slice(0, 600));
      check('the older-iOS list was made from the page\'s own style sheets', r.ok && m.olderIos && Array.isArray(m.olderIos.uses) && m.olderIos.scanned && (m.olderIos.scanned.sheets > 0 || m.olderIos.scanned.inPage), JSON.stringify(m.olderIos || null).slice(0, 600));
      check('afterwards the session is back on its own device', r.ok && r.device === 'mobile' && /mobile \(emulated\)/.test(r.conditions?.line || ''), JSON.stringify([r.device, r.conditions?.line]));
      if (r.ok) await show('matrix', path.join(dir, '0001', 'matrix.jpg'));
    } catch (e) {
      check('the matrix ran to the end', false, String(e.message || e).split('\n')[0]);
    } finally { await s.close().catch(() => {}); }
  },
});
ITEMS.push({
  id: 'gestures', name: 'Long press, pinch, pull to refresh, drag, and what back does with something open', where: 'linux',
  run: async (check, note) => {
    const { execFile } = await import('node:child_process');
    const dirHere = path.dirname(fileURLToPath(import.meta.url));
    const out = await new Promise((resolve) => execFile(process.execPath, ['selftest-gestures.mjs'], { cwd: dirHere, maxBuffer: 16 * 1024 * 1024, timeout: 420000 }, (err, stdout, stderr) => resolve(`${stdout}\n${stderr}`)));
    const results = [...out.matchAll(/^(PASS|FAIL)  (.+)$/gm)];
    const failed = results.filter((m) => m[1] === 'FAIL');
    check(`gestures on test pages (${results.length} checks)`, results.length >= 34 && !failed.length, failed.map((m) => m[2]).join('; ') || out.trim().split('\n').slice(-3).join(' | '));

    // A public page on an Android phone: hold a link, enlarge the page, pull it down, follow a link and go back.
    const [url, links] = (process.env.CHECK_GESTURES || 'https://en.m.wikipedia.org/wiki/Barcode|p a[href]').split('|');
    const dir = path.join(OUT, 'gestures');
    let s;
    try { s = await startLocal({ url, outDir: dir, device: 'android' }); }
    catch (e) { check('the public page opens', false, String(e.message || e).split('\n')[0]); return; }
    let seq = 0;
    const run = (c) => s.execute({ ...c, seq: ++seq });
    try {
      let r = await run({ action: 'observe' });
      note(`${url}. Conditions: ${r.conditions?.line}`);
      const first = s.page().url();
      // One link of the page's text that can be seen and sits on one line (the middle of a link that wraps is not on it).
      const pick = await s.page().evaluate((sel) => {
        let all = [...document.querySelectorAll(sel)], from = sel;
        if (!all.length) { all = [...document.querySelectorAll('main a[href], [role="main"] a[href], #content a[href]')]; from = 'the links of the page\'s main part'; }
        // To another page of the same site (not a note further down this page, not a file, not another site).
        const onward = (a) => { try { const u = new URL(a.href); return u.origin === location.origin && u.pathname !== location.pathname && !/\.\w{2,4}$/.test(u.pathname); } catch { return false; } };
        const seen = all.filter((a) => onward(a) && (!a.checkVisibility || a.checkVisibility()) && a.getClientRects().length === 1 && a.getBoundingClientRect().width > 24);
        return { all: all.length, seen: seen.length, href: seen[0] ? seen[0].getAttribute('href') : null, words: seen[0] ? seen[0].textContent.trim().slice(0, 40) : null, from, sample: all.slice(0, 3).map((a) => a.getAttribute('href')), page: { title: document.title, links: document.querySelectorAll('a[href]').length, paragraphs: document.querySelectorAll('p').length } };
      }, links);
      note(`links that fit ${pick.from}: ${pick.all}, of which ${pick.seen} lead to another page of the site and can be seen on one line; the first is used: "${pick.words}"${pick.seen ? '' : ` (the first links: ${JSON.stringify(pick.sample)}; the page: ${JSON.stringify(pick.page)})`}`);
      const link = pick.href ? `a[href="${pick.href.replace(/["\\]/g, '\\$&')}"]` : links;
      r = await run({ action: 'longpress', selector: link });
      note(r.gesture?.line || r.error);
      check('a long press on a link of a public page does not follow it, and the result says what the phone shows', r.ok && s.page().url() === first && r.gesture?.on === 'link' && /Chrome's menu for the link/.test(r.gesture.phoneShows), JSON.stringify(r.gesture || r.error));
      r = await run({ action: 'pinch', direction: 'out', selector: link });
      note(r.gesture?.line || r.error);
      const scale = await s.page().evaluate(() => visualViewport.scale);
      check('a pinch enlarges it, or the result says what forbids that; the stamp says when the page is enlarged', r.ok && (r.gesture.zoomed ? scale > 1.5 && /page enlarged to \d+% by a pinch/.test(r.conditions?.line || '') : scale === 1 && /does not zoom|took the two fingers/.test(r.gesture.line)), JSON.stringify([scale, r.gesture || r.error, r.conditions?.line]));
      await show('gestures-pinch', path.join(dir, String(seq).padStart(4, '0'), 'shot.jpg'));
      r = await run({ action: 'pinch', direction: 'reset' });
      check('pinch reset puts it back', r.ok && (await s.page().evaluate(() => visualViewport.scale)) === 1 && !/by a pinch/.test(r.conditions?.line || ''), JSON.stringify(r.gesture || r.error));
      await run({ action: 'scroll', to: 'top' });   // the hold and the pinch moved the page to the link
      r = await run({ action: 'pull' });
      // This page moves by itself after it has loaded (a banner comes in above the text), so "the top" may be some
      // pixels off again by now. The pull then scrolls there and says so; a person pulls once more, and so does this.
      if (r.ok && r.gesture?.atTop === false) { note(r.gesture.line); r = await run({ action: 'pull' }); }
      note(r.gesture?.line || r.error);
      check('a pull down from the top says what refreshes: the browser, the page, or nothing', r.ok && r.gesture?.atTop === true && typeof r.gesture.reloaded === 'boolean' && /the browser's own refresh: /.test(r.gesture.line), JSON.stringify(r.gesture || r.error));
      r = await run({ action: 'tap', selector: link });
      const second = s.page().url();
      r = await run({ action: 'back' });
      note(r.gesture?.line || r.error);
      check('after following a link, back returns to the page before, said in words', r.ok && second !== first && s.page().url() === first && r.gesture?.did === 'went to the page before', JSON.stringify([first, second, s.page().url(), r.gesture || r.error]));
      r = await run({ action: 'back' });
      note(r.gesture?.line || r.error);
      check('on the first page of the tab, back says that it leaves the site', r.ok && r.gesture?.did === 'left the site' && s.page().url() === first, JSON.stringify(r.gesture || r.error));
    } catch (e) {
      check('the check ran to the end', false, String(e.message || e).split('\n')[0]);
    } finally { await s.close().catch(() => {}); }
  },
});
ITEMS.push({
  id: 'installed', name: 'A page opened as an installed web app: its own window, display-mode standalone, the service worker and its updates', where: 'linux',
  run: async (check, note) => {
    const { execFile } = await import('node:child_process');
    const dirHere = path.dirname(fileURLToPath(import.meta.url));
    const out = await new Promise((resolve) => execFile(process.execPath, ['selftest-installed.mjs'], { cwd: dirHere, maxBuffer: 16 * 1024 * 1024, timeout: 420000 }, (err, stdout, stderr) => resolve(`${stdout}\n${stderr}`)));
    const results = [...out.matchAll(/^(PASS|FAIL)  (.+)$/gm)];
    const failed = results.filter((m) => m[1] === 'FAIL');
    check(`a test app installed, updated and reopened (${results.length} checks)`, results.length >= 22 && !failed.length, failed.map((m) => m[2]).join('; ') || out.trim().split('\n').slice(-3).join(' | '));

    // A public installable web app (a documentation example).
    const url = process.env.CHECK_INSTALLED || 'https://mdn.github.io/pwa-examples/js13kpwa/';
    const dir = path.join(OUT, 'installed');
    let s;
    const t0 = Date.now();
    try { s = await startLocal({ url, outDir: dir, device: 'mobile', installed: true }); }
    catch (e) { check('the public web app is installed and opened', false, String(e.message || e).split('\n')[0]); return; }
    const startMs = Date.now() - t0;
    let seq = 0;
    const run = (c) => s.execute({ ...c, seq: ++seq });
    try {
      let r = await run({ action: 'observe' });
      note(`${url}: installed and opened in ${(startMs / 1000).toFixed(1)} s. Conditions: ${r.conditions?.line}`);
      note(r.app?.line || '');
      for (const l of r.app?.install || []) note(`  ${l}`);
      for (const l of r.app?.notes || []) note(`  - ${l}`);
      // What is seen of the page, times how large it is shown: the window's own height, also for a page that is wider
      // than the screen and so is shown shrunk (innerHeight then counts the page's pixels, not the window's).
      const told = await s.page().evaluate(() => ({ standalone: matchMedia('(display-mode: standalone)').matches, h: Math.round(visualViewport.height * visualViewport.scale), inner: innerHeight }));
      check('a public web app runs as an installed app: display-mode standalone, the phone\'s whole screen, said in the stamp', r.ok && told.standalone && Math.abs(told.h - 852) <= 2 && /window 393x852/.test(r.conditions?.line || '') && r.app?.displayMode === 'standalone' && /installed web app, display-mode standalone/.test(r.conditions?.line || ''), JSON.stringify({ told, app: r.app?.line, e: r.error }));
      check('its manifest and service worker are read', !!r.app?.manifest?.name && r.app.worker && !r.app.worker.none, JSON.stringify({ m: r.app?.manifest, w: r.app?.worker }));
      await show('installed', path.join(dir, String(seq).padStart(4, '0'), 'shot.jpg'));
      r = await run({ action: 'app', value: 'update' });
      note(`app update: ${r.app?.update?.words || r.error}`);
      check('app update asks the server for a new version and says what it found', r.ok && r.app?.update?.asked === true && !r.app.update.error, JSON.stringify(r.app?.update || r.error));
      r = await run({ action: 'app', value: 'relaunch' });
      check('app relaunch closes the app and opens it again, still standalone', r.ok && r.app?.displayMode === 'standalone', JSON.stringify(r.app?.line || r.error));
    } catch (e) {
      check('the check ran to the end', false, String(e.message || e).split('\n')[0]);
    } finally { await s.close().catch(() => {}); }
  },
});
// With SHOW_IMAGES=1 a few pictures are printed into the log (base64), for a write-up.
async function show(label, file) {
  if (!process.env.SHOW_IMAGES) return;
  let b64;
  try { b64 = (await fs.readFile(file)).toString('base64'); } catch { return; }
  for (let i = 0; i < b64.length; i += 60000) console.log(`IMG ${label} ${b64.slice(i, i + 60000)}`);
  console.log(`IMGEND ${label}`);
}

// CHECK_STANDIN=1 runs the Windows item on another system for development (its "real" checks then fail, as they should).
const here = onWindows || process.env.CHECK_STANDIN ? 'windows' : process.platform === 'darwin' ? 'mac' : process.env.BRIDGE_ANDROID_HOME ? 'android' : 'linux';
let ran = 0;
const only = (process.env.CHECK_ITEMS || '').split(',').map((x) => x.trim()).filter(Boolean);
// Each item runs in a process of its own (a session engine serves one session), and reports back in a file.
import { spawnSync } from 'node:child_process';
const PART = process.env.CHECK_PART || '';
const lines = PART ? [] : [`# browser-bridge weekly self-check`, '', `Machine: ${os.type()} ${os.release()} (${process.env.ImageOS || 'local'} ${process.env.ImageVersion || ''}). Page: ${PAGE}`, ''];
const versions = {};
const broken = [];
for (const item of ITEMS) {
  if ((item.where !== here && (item.where !== 'any' || here === 'mac' || here === 'android')) || (only.length && !only.includes(item.id))) continue;
  ran++;
  if (!PART) {
    await fs.mkdir(OUT, { recursive: true });
    const partFile = path.join(OUT, `part-${item.id}.json`);
    await fs.rm(partFile, { force: true });
    spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { stdio: 'inherit', env: { ...process.env, CHECK_PART: partFile, CHECK_ITEMS: item.id }, timeout: (item.minutes || 8) * 60000 });
    let part = null;
    try { part = JSON.parse(await fs.readFile(partFile, 'utf8')); } catch {}
    if (!part) { broken.push(item.id); lines.push(`## BROKEN: ${item.name} (\`${item.id}\`)`, '', '- **FAILED**: the check stopped before it could report (crash or time-out)', ''); continue; }
    lines.push(...part.lines);
    Object.assign(versions, part.versions);
    if (part.broken) broken.push(item.id);
    continue;
  }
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

if (PART) { await fs.writeFile(PART, JSON.stringify({ lines, versions, broken: broken.length > 0 })); process.exit(0); }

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
