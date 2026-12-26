import http from 'node:http';
import { Driver } from '../mac/driver.mjs';
const page = `<!doctype html><title>t</title><body style="margin:0"><button id=b style="position:absolute;left:0;top:0;width:200px;height:100px" onclick="window.said=confirm('Really?')">c</button><input id=i style="position:absolute;left:0;top:150px;width:200px;height:50px"><script>window.ev=[];for(const t of ['keydown','keyup'])addEventListener(t,(e)=>ev.push([t,e.key,e.code,e.shiftKey]),true)</script>`;
const srv = http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end(page); }).listen(8800);
const t0 = Date.now(), log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}]`, ...a.map((x) => JSON.stringify(x)));
const nap = (ms) => new Promise((ok) => setTimeout(ok, ms));
const tryit = async (n, p) => { const t = Date.now(); let v; try { v = await p(); } catch (e) { v = `ERR ${e.message}`; } log(n, v === undefined ? null : v, `${Date.now() - t} ms`); return v; };
const d = await Driver.start(); log('open');
const open = async () => { await d.ask('POST', '/url', { url: 'http://localhost:8800/' }); await nap(1500); };
await open();
await tryit('focus', () => d.click(50, 170)); await tryit('shift+tab', () => d.keys(['\uE004'], ['\uE008'])); await tryit('events', () => d.evaluate(() => [ev, document.activeElement.tagName]));
await tryit('click i', () => d.click(50, 170)); await tryit('tab', () => d.keys(['\uE004'])); await tryit('events', () => d.evaluate(() => [ev, document.activeElement.tagName]));
// the page's message while the click that raised it has not come back
const pending = tryit('click comes back', () => d.ask('POST', '/actions', { actions: [{ type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions: [Driver.to(50, 50), { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }] }] }, 25000));
await nap(400);
for (let i = 0; i < 3; i++) { await tryit(`alert/text ${i}`, () => d.ask('GET', '/alert/text', null, 3000)); await nap(300); }
await tryit('execute', () => d.ask('POST', '/execute/sync', { script: 'return 1', args: [] }, 2000));
await tryit('alert/text after execute', () => d.ask('GET', '/alert/text', null, 3000));
await tryit('screenshot', async () => (await d.ask('GET', '/screenshot', null, 3000)).length);
await tryit('accept', () => d.ask('POST', '/alert/accept', {}, 4000));
await pending;
await tryit('said', () => d.ask('POST', '/execute/sync', { script: 'return window.said', args: [] }, 4000));
// the same by the element's own click
await tryit('reopen', open);
const el = await tryit('element', () => d.ask('POST', '/element', { using: 'css selector', value: '#b' }, 4000));
const p2 = tryit('element click comes back', () => d.ask('POST', `/element/${Object.values(el || {})[0]}/click`, {}, 12000));
await nap(500); await tryit('alert/text', () => d.ask('GET', '/alert/text', null, 3000)); await tryit('dismiss', () => d.ask('POST', '/alert/dismiss', {}, 4000)); await p2;
await tryit('said', () => d.ask('POST', '/execute/sync', { script: 'return window.said', args: [] }, 4000));
await d.close(); process.exit(0);
