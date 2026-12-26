#!/usr/bin/env node
// Self-test for page health (health.mjs, docs/health.md), against a local site whose faults are known in advance.
// No network.
//
//   errors   a console error, an uncaught script error, a request that fails, an answer with an error status;
//            in a window the page opened; what does not count (a request the tool stopped itself, one the
//            browser cancelled, a download, the browser saying the same failure twice)
//   load     a page whose server answers late and whose picture arrives later still
//   accessibility   a page that breaks known rules and one that breaks none; a page whose own rules forbid
//            inserted script; a change of address inside a page; a page that changed without one ("health")
//   off      a session that did not ask for health carries none and nothing is put into its pages
//   signed in   public results carry numbers and places but no text of the account; private results carry all
//   batch    a job with "health": true
//
//   node selftest-health.mjs     (BROWSER=webkit|firefox for another Linux browser; on Windows: real Edge;
//                                 HEALTH_OS=windows elsewhere: the Windows path with a stand-in for Edge)
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Health, accessibilityInShort, accessibilityLine, errorsLine, loadLine, mergeReports } from './health.mjs';
import { startLocal } from './session.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const run0 = promisify(execFile);
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-health-test-'));
const onWindows = process.platform === 'win32' || process.env.HEALTH_OS === 'windows';
const browserName = process.env.BROWSER || (onWindows ? 'edge' : 'chromium');
let failures = 0;
const check = (name, cond, detail = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail ? `  (${String(detail).slice(0, 700)})` : ''}`); if (!cond) failures++; };
const read = (p) => fs.readFile(p).catch(() => null);
const walk = async (d) => { const out = []; for (const e of await fs.readdir(d, { withFileTypes: true }).catch(() => [])) { const p = path.join(d, e.name); if (e.isDirectory()) out.push(...await walk(p)); else out.push(p); } return out; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------- the site
const PASSWORD = 'Heron-Quartz-58!k', ACCOUNT_MARK = 'ACCOUNT-WORDS-7hq2m', QUERY_TOKEN = 'tok' + 'Zr8Lq3Wn6Xv1Bd', TOKEN = 'sess' + 'Pm4Vt9Ky2Hc7Ja';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const page = (title, body, { lang = ' lang="en"', head = '' } = {}) => `<!doctype html><html${lang}><head><meta charset="utf-8"><title>${title}</title>${head}</head><body style="font:18px Arial;margin:40px;color:#111;background:#fff">${body}</body></html>`;
const good = (title, inner) => page(title, `<main><h1>${title}</h1>${inner}</main>`);
let closedPort = 9;
const SITE = {
  '/': () => good('A healthy page', '<p>Nothing is wrong here.</p><label for="q">Search</label> <input id="q" type="text"> <a id="tobroken" href="/broken">A broken page</a> <a id="tofile" href="/report.csv">A file</a> <img src="/dot.png" alt="A dot" width="20" height="20">'),
  '/broken': () => page('A broken page', `<h1>Broken</h1><img src="/dot.png" width="20" height="20"><img src="/missing.png" alt="missing" width="20" height="20"><input type="text" id="nolabel"><p style="color:#bbb;background:#fff">Faint words that are hard to read.</p>
    <script>console.error('BOOM-console', 42); console.warn('only a warning'); setTimeout(() => { throw new Error('BOOM-uncaught'); }, 10); fetch('http://127.0.0.1:${closedPort}/nothing').catch(() => {});</script>`, { lang: '' }),
  '/slow': () => good('A slow page', '<p>The server took its time.</p><img src="/late.png" alt="Late" width="20" height="20">'),
  '/spa': () => good('One page, two addresses', `<p id="where">first</p><button id="go" type="button">Go to the second view</button><button id="open" type="button">Open the panel</button><div id="view"></div>
    <script>document.getElementById('go').onclick = () => { history.pushState({}, '', '/spa/second'); document.getElementById('where').textContent = 'second'; document.getElementById('view').innerHTML = '<input type="text" id="second-field">'; };
    document.getElementById('open').onclick = () => { document.getElementById('view').innerHTML += '<div role="dialog"><img src="/dot.png" width="20" height="20"></div>'; };</script>`),
  '/sends': () => good('A page that sends', `<button id="send" type="button">Send</button><p id="said"></p>
    <script>document.getElementById('send').onclick = () => fetch('/collect', { method: 'POST', body: 'x=1' }).then(() => { said.textContent = 'sent'; }, () => { said.textContent = 'not sent'; });</script>`),
  '/leaves': () => good('A page that leaves', '<p>Going elsewhere while a picture is still on its way.</p><img src="/hang.png" alt="Never arrives" width="20" height="20"><script>setTimeout(() => { location.href = "/"; }, 300);</script>'),
  '/opens': () => good('A page that opens a window', '<button id="pop" type="button">Open a window</button><script>document.getElementById("pop").onclick = () => window.open("/popup", "_blank");</script>'),
  '/popup': () => good('The opened window', '<p>In its own window.</p><script>console.error("BOOM-in-the-other-window");</script>'),
  '/strict': () => page('A strict page', '<h1>Strict</h1><input type="text" id="nolabel">', { lang: '' }),
  '/account': (signed) => (signed ? page('Account', `<main><h1>Account</h1><p>${ACCOUNT_MARK}</p><img src="/dot.png" width="20" height="20" data-owner="${ACCOUNT_MARK}"><a id="out" href="/">Leave</a></main>
    <script>console.error('could not refresh ${ACCOUNT_MARK}'); setTimeout(() => { throw new Error('account ${ACCOUNT_MARK} failed'); }, 10); fetch('/api/orders?token=${QUERY_TOKEN}').catch(() => {});</script>`) : good('Not signed in', '<p>Please sign in.</p>')),
  '/login': () => good('Sign in', '<form method="post" action="/login"><label for="pw">Password</label> <input id="pw" name="password" type="password"> <button id="go">Sign in</button></form>'),
};
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const send = (code, body, headers = {}) => { res.writeHead(code, { 'cache-control': 'no-store', ...headers }); res.end(body); };
  const signed = (req.headers.cookie || '').includes(`sid=${TOKEN}`);
  if (u.pathname === '/login' && req.method === 'POST') {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => (new URLSearchParams(body).get('password') === PASSWORD ? send(303, '', { location: '/account', 'set-cookie': `sid=${TOKEN}; Path=/; HttpOnly` }) : send(303, '', { location: '/login' })));
    return;
  }
  if (u.pathname === '/dot.png') return send(200, PNG, { 'content-type': 'image/png' });
  if (u.pathname === '/late.png') { await sleep(500); return send(200, PNG, { 'content-type': 'image/png' }); }
  if (u.pathname === '/hang.png') { await sleep(4000); return send(200, PNG, { 'content-type': 'image/png' }); }
  if (u.pathname === '/report.csv') return send(200, 'id,name\n1,Ada\n', { 'content-type': 'text/csv', 'content-disposition': 'attachment; filename="report.csv"' });
  if (u.pathname === '/notes.txt') return send(200, 'plain words, not a page\n', { 'content-type': 'text/plain' });
  if (u.pathname === '/collect') return send(200, 'ok');
  if (u.pathname === '/favicon.ico') return send(200, PNG, { 'content-type': 'image/png' });
  if (u.pathname === '/spa/second') return send(200, SITE['/spa'](), { 'content-type': 'text/html; charset=utf-8' });
  const make = SITE[u.pathname];
  if (!make) return send(404, 'not found', { 'content-type': 'text/plain' });
  if (u.pathname === '/slow') await sleep(700);
  send(200, make(signed), { 'content-type': 'text/html; charset=utf-8', ...(u.pathname === '/strict' ? { 'content-security-policy': "default-src 'self'; script-src 'none'" } : {}) });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
// A port nothing listens on, for a request that cannot connect.
{ const probe = http.createServer(); await new Promise((r) => probe.listen(0, '127.0.0.1', r)); closedPort = probe.address().port; await new Promise((r) => probe.close(r)); }

// ---------------------------------------------------------------------------- sorting what was seen
{
  const h = new Health({ isBlocked: (u) => u.endsWith('/collect') });
  const ev = (kind, e) => h.add(kind, e);
  ev('http', { status: 404, method: 'GET', url: 'https://a.example/x.png?k=SECRETQUERY', full: 'https://a.example/x.png?k=SECRETQUERY', type: 'image' });
  ev('console', { text: 'Failed to load resource: the server responded with a status of 404 (Not Found)', url: 'https://a.example/x.png?k=SECRETQUERY', line: 0 });
  ev('console', { text: 'TypeError: x is undefined, said the page about SECRETWORDS', url: 'https://a.example/app.js?v=3', line: 12 });
  ev('failed', { method: 'POST', url: 'https://a.example/collect', full: 'https://a.example/collect', error: 'net::ERR_FAILED', type: 'fetch', cancelled: false });
  ev('console', { text: 'Failed to load resource: net::ERR_FAILED', url: 'https://a.example/collect', line: 0 });
  ev('failed', { method: 'GET', url: 'https://a.example/video.mp4', full: 'https://a.example/video.mp4', error: 'net::ERR_ABORTED', type: 'media', cancelled: true });
  ev('failed', { method: 'GET', url: 'https://b.example/api', full: 'https://b.example/api', error: 'net::ERR_CONNECTION_REFUSED', type: 'fetch', cancelled: false });
  ev('page', { text: 'ReferenceError: nope is not defined', url: 'https://a.example/app.js?v=3', line: 40 });
  // Firefox's line about a request that could not connect (the request itself is listed above).
  ev('console', { text: '[JavaScript Error: "Cross-Origin Request Blocked: The Same Origin Policy disallows reading the remote resource at https://b.example/api. (Reason: CORS request did not succeed). Status code: (null)."]', url: '', line: 0 });
  const all = h.since(0);
  check('what the browser says twice about one request is listed once; what the tool stopped itself and what the browser cancelled are not counted',
    all.counts.httpErrors === 1 && all.counts.consoleErrors === 1 && all.counts.failedRequests === 1 && all.counts.pageErrors === 1 && all.notCounted.saidTwice === 2 && all.notCounted.causedByBlocking === 2 && all.notCounted.cancelled === 1, JSON.stringify(all));
  {
    // The installed Firefox hands the same line over as a script error without a place, and without its first words.
    const f = new Health({ isBlocked: (u) => u.endsWith('/collect') }), said = (u, why) => ({ text: `The Same Origin Policy disallows reading the remote resource at ${u}. (Reason: ${why}). Status code: (null).`, url: '', line: 0 });
    for (const u of ['https://b.example/api', 'https://b.example/collect']) f.add('failed', { method: 'GET', url: u, full: u, error: 'NS_ERROR_CONNECTION_REFUSED', type: 'fetch', cancelled: false });
    f.add('page', said('https://b.example/api', 'CORS request did not succeed'));
    f.add('page', said('https://b.example/collect', 'CORS request did not succeed'));
    f.add('page', said('https://c.example/data', 'CORS header ‘Access-Control-Allow-Origin’ missing'));
    f.add('page', { text: 'nope is not defined', url: 'https://a.example/app.js', line: 4 });
    const r = f.since(0);
    check('...also as the installed Firefox says it: no script error, once with its request, and a refused answer is a console error', r.counts.pageErrors === 1 && r.counts.failedRequests === 1 && r.counts.consoleErrors === 1 && /c\.example/.test(r.consoleErrors[0].text) && r.notCounted.saidTwice === 1 && r.notCounted.causedByBlocking === 2, JSON.stringify(r));
  }
  const mark = h.mark();
  ev('page', { text: 'later', url: '', line: 0 });
  check('a report covers what happened since the one before', h.since(mark).counts.pageErrors === 1 && h.since(mark).counts.httpErrors === 0);
  const shy = JSON.stringify(h.since(0, { describeOnly: true }));
  check('described only: numbers, kinds and places, without message text or what follows "?" in an address', !/SECRETQUERY|SECRETWORDS|v=3|is not defined/.test(shy) && shy.includes('https://a.example/app.js:12') && shy.includes('https://a.example/x.png') && shy.includes('"status":404'), shy);
  check('the one-line summary names each kind and what was left out of the count', /1 console error, 1 uncaught script error, 1 failed request, 1 HTTP error/.test(errorsLine(all.counts, all.notCounted)) && /not counted/.test(errorsLine(all.counts, all.notCounted)) && errorsLine({ consoleErrors: 0, pageErrors: 0, failedRequests: 0, httpErrors: 0 }) === 'no errors', errorsLine(all.counts, all.notCounted));
  const many = new Health();
  for (let i = 0; i < 1000; i++) many.add('page', { text: `e${i}`, url: '', line: 0 });
  check('a page that never stops failing does not fill the memory, and the result says how many were dropped', many.events.length <= 400 && many.since(0).dropped === 1000 - many.events.length);
  const merged = mergeReports([{ counts: { pageErrors: 1 }, pageErrors: [{ text: 'a' }], load: { loadMs: 10, firstByteMs: 1, domReadyMs: 5, firstPaintMs: null, largestPaintMs: null, requests: 2, transferredBytes: 100 } }, { counts: { pageErrors: 2, httpErrors: 1 }, pageErrors: [{ text: 'b' }, { text: 'c' }], httpErrors: [{ status: 500 }], accessibility: { rulesBroken: 0, rules: [], needsReview: 0 } }]);
  check('several steps\' reports add up to one', merged.counts.pageErrors === 3 && merged.counts.httpErrors === 1 && merged.pageErrors.length === 3 && /3 uncaught script errors, 1 HTTP error; loaded in 10 ms.*; accessibility: no rule broken/.test(merged.line), merged.line);
  check('a load still in progress and a scan that failed are said as such', loadLine({ loadMs: null, domReadyMs: 800, firstByteMs: 100, firstPaintMs: null, largestPaintMs: null, requests: 0 }).startsWith('DOM ready in 800 ms, still loading') && accessibilityLine({ error: 'x' }) === 'accessibility: not scanned (x)' && accessibilityLine(null) === '');
  const short = accessibilityInShort({ violations: [{ id: 'b', impact: 'minor', help: 'B', count: 9, examples: [{ target: '#x' }] }, { id: 'a', impact: 'critical', help: 'A', count: 1, examples: [{ target: '#secret-id' }] }], incompleteNeedsReview: [], passesCount: 3, scanner: 'axe', note: 'n' }, { texts: false });
  check('the worst rules come first, and without texts no selector of the page is given', short.rules[0].id === 'a' && short.elements === 10 && !JSON.stringify(short).includes('secret-id'), JSON.stringify(short));
}

// ---------------------------------------------------------------------------- sessions
const kind = onWindows ? { os: 'windows', browser: browserName, device: 'desktop' } : { browser: browserName, device: 'desktop' };
let seq = 0, s = null, out = null;
const openAt = async (name, url, extra = {}) => {
  out = path.join(tmp, name); seq = 0;
  s = await startLocal({ url, outDir: out, detail: 1, ...kind, ...extra });
};
const run = async (c) => s.execute({ ...c, seq: ++seq });
const dirOf = (r) => path.join(out, String(r.seq).padStart(4, '0'));
const fileOf = async (r) => JSON.parse(((await read(path.join(dirOf(r), 'health.json'))) || '{}').toString());
const ids = (r) => (r.health?.accessibility?.rules || []).map((x) => x.id);

console.log(`page health, in ${process.platform === 'win32' ? 'real Edge on Windows' : onWindows ? 'the Windows path with a stand-in for Edge' : browserName}; results in ${tmp}`);

// ---- off: a session that did not ask
await openAt('off', `${base}/broken`);
try {
  let r = await run({ action: 'observe' });
  check('a session that did not ask for health carries none', r.ok && r.health === undefined && !(await walk(out)).some((f) => /health\.json$/.test(f)), JSON.stringify(r.health));
  r = await run({ action: 'evaluate', script: '[typeof window.axe, document.scripts.length].join(",")' });
  check('...and nothing was put into its page', r.value === 'undefined,1', r.value);
  r = await run({ action: 'health' });
  const h = r.health || {};
  check('"health" switches it on from that step, says so, and says errors from before were not watched', r.ok && /on from this step/.test(r.healthOn || '') && h.since === 'this step' && !h.counts && h.accessibility?.rulesBroken > 0 && h.load?.loadMs > 0, JSON.stringify({ on: r.healthOn, h }).slice(0, 600));
  check('...with the step\'s picture beside it', r.files.some((f) => /\.jpg$/.test(f)) && r.files.includes('health.json'), r.files.join(','));
  r = await run({ action: 'evaluate', script: '[typeof window.axe, document.scripts.length, document.querySelectorAll("iframe,style,link").length].join(",")' });
  check('after a scan the page is as it was: the scanner is gone and no element was added', r.value === 'undefined,1,0', r.value);
} finally { await s.close(); }

// ---- on: errors, load, accessibility
await openAt('on', `${base}/`, { health: true });
try {
  let r = await run({ action: 'observe' });
  let h = r.health || {};
  check('a healthy page: no errors, no rule broken, and the result says both in one line', r.ok && !h.counts && h.accessibility?.rulesBroken === 0 && /^no errors since the session started; loaded in .*accessibility: no rule broken/.test(h.line || ''), JSON.stringify(h).slice(0, 700));
  const l = h.load || {};
  check('...with the load as the browser recorded it: first byte, DOM ready, load, requests, bytes', l.firstByteMs > 0 && l.domReadyMs >= l.firstByteMs && l.loadMs >= l.domReadyMs && l.requests >= 2 && l.transferredBytes > 300 && /data centre/.test(l.note || ''), JSON.stringify(l));
  check('...and what this browser does not report is named, not left out silently', (l.firstPaintMs > 0 || (l.notMeasured || []).some((x) => /first paint/.test(x))) && (l.largestPaintMs > 0 || (l.notMeasured || []).some((x) => /largest paint/.test(x))), JSON.stringify(l));
  check('the conditions the numbers were taken under are in the result and in health.json', !!r.conditions?.line && (await fileOf(r)).conditions === r.conditions.line && (await fileOf(r)).accessibilityScan?.scanner?.startsWith('axe-core'), JSON.stringify(await fileOf(r)).slice(0, 300));

  r = await run({ action: 'goto', url: `${base}/broken` });
  h = r.health || {};
  const texts = JSON.stringify(h);
  check('a broken page: the console error, the uncaught error, the request that could not connect and the missing picture are each counted once', r.ok && h.counts?.consoleErrors === 1 && h.counts?.pageErrors === 1 && h.counts?.failedRequests === 1 && h.counts?.httpErrors === 1, JSON.stringify({ c: h.counts, n: h.notCounted, e: [h.consoleErrors, h.pageErrors, h.failedRequests, h.httpErrors] }));
  check('...with their text, where they came from, and the address and status of the requests', texts.includes('BOOM-console') && texts.includes('BOOM-uncaught') && /\/broken:\d+/.test(texts) && h.httpErrors?.[0]?.status === 404 && /missing\.png$/.test(h.httpErrors?.[0]?.url || '') && h.failedRequests?.[0]?.url.includes(`:${closedPort}/nothing`) && !!h.failedRequests?.[0]?.error && !texts.includes('only a warning'), texts.slice(0, 900));
  check('...and the rules it breaks, worst first, each with where', ['image-alt', 'label', 'color-contrast', 'html-has-lang'].every((id) => ids(r).includes(id)) && h.accessibility.rules[0].impact === 'critical' && h.accessibility.rules.find((x) => x.id === 'label').examples[0] === '#nolabel' && /rules? broken on \d+ elements? \(\d+ critical/.test(h.line), JSON.stringify(h.accessibility).slice(0, 700));
  check('...scanned in this step, because the address changed', h.accessibility.scanned === 'this step' && !!h.load);
  const full = await fileOf(r);
  check('health.json has every entry and the scan in full (the markup of each element and why it fails)', full.consoleErrors?.length === 1 && full.accessibilityScan?.violations?.find((v) => v.id === 'label')?.examples?.[0]?.html?.includes('nolabel') && /label/i.test(full.accessibilityScan.violations.find((v) => v.id === 'label').examples[0].why), JSON.stringify(full).slice(0, 500));

  r = await run({ action: 'scroll', y: 50 });
  h = r.health || {};
  check('a step during which nothing went wrong says so, and gives the whole session\'s count beside it', r.ok && !h.counts && h.since === 'the previous step' && h.session?.consoleErrors === 1 && h.session?.httpErrors === 1 && /^no errors since the previous step/.test(h.line), JSON.stringify(h).slice(0, 500));
  check('...the page is not scanned again while its address stays the same: the numbers are repeated with the step they are from', !h.load && h.accessibility?.rulesBroken > 0 && !h.accessibility.rules && /^step 2:/.test(h.accessibility.scanned), JSON.stringify(h.accessibility));

  // ---- load
  r = await run({ action: 'goto', url: `${base}/slow` });
  const sl = r.health?.load || {};
  check('a server that answers late and a picture that arrives later still show in the load', r.ok && sl.firstByteMs >= 650 && sl.loadMs >= sl.firstByteMs + 400 && /loaded in \d/.test(r.health.line), JSON.stringify(sl));

  // ---- a new address without a new page; a change without a new address
  r = await run({ action: 'goto', url: `${base}/spa` });
  check('a page that breaks no rule', r.ok && r.health?.accessibility?.rulesBroken === 0, JSON.stringify(r.health?.accessibility));
  r = await run({ action: 'click', selector: '#go', waitMs: 300 });
  check('the page changes its address without loading anew: it is scanned again, and no load is reported for it', r.ok && /\/spa\/second$/.test(r.url) && ids(r).includes('label') && r.health.accessibility.scanned === 'this step' && !r.health.load, JSON.stringify(r.health).slice(0, 500));
  r = await run({ action: 'click', selector: '#open', waitMs: 300 });
  check('a panel opens without a change of address: the earlier scan stands, and the result says which step it is from', r.ok && !ids(r).length && /^step \d+:.*"health"/.test(r.health?.accessibility?.scanned || ''), JSON.stringify(r.health?.accessibility));
  r = await run({ action: 'health' });
  check('"health" scans the page as it is now, the open panel included', r.ok && ids(r).includes('image-alt') && r.health.accessibility.scanned === 'this step' && !r.healthOn, JSON.stringify(r.health?.accessibility).slice(0, 500));

  // ---- a page whose own rules forbid inserted script
  r = await run({ action: 'goto', url: `${base}/strict` });
  check('a page whose content security policy forbids every script is scanned all the same', r.ok && ids(r).includes('label') && ids(r).includes('html-has-lang') && !r.health.accessibility.error, JSON.stringify(r.health?.accessibility).slice(0, 400));

  // ---- what does not count
  r = await run({ action: 'goto', url: `${base}/sends` });
  r = await run({ action: 'click', selector: '#send', waitMs: 500 });
  h = r.health || {};
  check('a request the tool stopped because it sends data is not held against the page', r.ok && r.blockedWrites >= 1 && !h.counts && h.notCounted?.causedByBlocking >= 1 && /caused by the tool stopping a request that sends data, not counted/.test(h.line), JSON.stringify(h).slice(0, 500));
  r = await run({ action: 'goto', url: `${base}/leaves` });
  r = await run({ action: 'wait', ms: 1200 });
  h = r.health || {};
  check('a request the browser gave up because the page moved on is not a failure', r.ok && /\/$/.test(new URL(r.url).pathname) && !h.counts?.failedRequests && !h.counts?.consoleErrors, JSON.stringify(h).slice(0, 500));
  r = await run({ action: 'download', selector: '#tofile' });
  h = r.health || {};
  check('a link that turns into a download is not a failed request', r.ok && r.downloads?.[0]?.name === 'report.csv' && !h.counts, JSON.stringify({ h, d: r.downloads, e: r.error }).slice(0, 500));

  // ---- a file in the window
  r = await run({ action: 'goto', url: `${base}/notes.txt` });
  check('a window that shows a file and not a page: nothing is scanned, and the result says why', r.ok && /shows a file/.test(r.health?.accessibility?.error || '') && /accessibility: not scanned/.test(r.health.line), JSON.stringify(r.health).slice(0, 400));

  // ---- every window
  r = await run({ action: 'goto', url: `${base}/opens` });
  r = await run({ action: 'click', selector: '#pop', waitMs: 1200 });
  check('an error in a window the page opened is counted too', r.ok && JSON.stringify(r.health || {}).includes('BOOM-in-the-other-window'), JSON.stringify(r.health).slice(0, 500));

  // ---- a failed step still reports
  r = await run({ action: 'goto', url: `${base}/nowhere` });
  check('a page that answers "not found" is an HTTP error of the page itself', r.health?.counts?.httpErrors >= 1 && r.health.httpErrors.some((e) => e.status === 404 && /\/nowhere$/.test(e.url) && e.type === 'document'), JSON.stringify(r.health).slice(0, 500));
  const all = (await Promise.all((await walk(out)).filter((f) => /\.json$/.test(f)).map((f) => read(f)))).map((b) => b.toString()).join('\n');
  check('nothing of the machine is in a health report (no path of its disk)', !all.includes(tmp) && !all.includes(here) && !/"(url|at|address)": "file:/.test(all));
} finally { await s.close(); }

// ---- signed in: public results describe, private results carry
for (const channel of ['git', 'relay']) {
  await openAt(`signed-${channel}`, `${base}/login`, { channel, health: true, secrets: { values: { SHOP_PASS: PASSWORD }, sites: { SHOP_PASS: ['127.0.0.1'] } } });
  try {
    await run({ action: 'type', selector: '#pw', secret: 'SHOP_PASS' });
    const r = await run({ action: 'click', selector: '#go', waitMs: 900 });
    const h = r.health || {};
    const written = (await Promise.all((await walk(out)).filter((f) => /\.(json|md|txt)$/.test(f)).map((f) => read(f)))).map((b) => b.toString()).join('\n');
    const said = JSON.stringify(h);
    if (channel === 'git') {
      check('signed in, public results: the errors of the account page are counted and placed', r.ok && /\/account$/.test(r.url) && h.counts?.consoleErrors === 1 && h.counts?.pageErrors === 1 && h.counts?.httpErrors === 1 && /\/account:\d+/.test(said) && said.includes('/api/orders') && h.accessibility?.rulesBroken >= 1, said.slice(0, 900));
      check('...but no message text, nothing after "?" in an address and no markup of the page is published, and the result says why', !written.includes(ACCOUNT_MARK.slice(0, 13)) && !written.includes(QUERY_TOKEN) && !said.includes('"text"') && !said.includes('"examples"') && /signed in and its results are public/.test(h.withheld || '') && /--private/.test(h.withheld), `${said.slice(0, 500)} | mark in files: ${written.includes(ACCOUNT_MARK.slice(0, 13))}`);
    } else {
      check('signed in, private session: the texts, the full addresses and where each rule fails are all there', r.ok && said.includes(ACCOUNT_MARK) && said.includes('token=') && !h.withheld && (h.accessibility?.rules || []).some((x) => x.examples?.length), said.slice(0, 900));
    }
    check(`...and neither the password nor the sign-in cookie is in anything the session wrote (${channel === 'git' ? 'public' : 'private'})`, !written.includes(PASSWORD) && !written.includes(TOKEN));
  } finally { await s.close(); }
}

// ---------------------------------------------------------------------------- batch
if (!onWindows) {
  const batch = path.join(tmp, 'batch');
  const job = { url: `${base}/broken`, preset: 'glance', browsers: [browserName], devices: ['desktop'], health: true };
  await run0(process.execPath, [path.join(here, 'capture.mjs')], { env: { ...process.env, JOB_JSON: JSON.stringify(job), RUN_LABEL: 'health-test', OUT_DIR: batch }, cwd: here }).catch((e) => console.log(String(e.stderr || e).slice(0, 400)));
  const manifest = JSON.parse((await read(path.join(batch, 'manifest.json')) || '{}').toString());
  const v = (manifest.variants || [])[0] || {};
  const dir = path.join(batch, v.dir || 'x');
  const h = JSON.parse(((await read(path.join(dir, 'health.json'))) || '{}').toString());
  const net = JSON.parse(((await read(path.join(dir, 'network.json'))) || '{}').toString());
  const summary = ((await read(path.join(dir, 'summary.md'))) || '').toString();
  check('a batch job with "health": true writes health.json for each page and says it in the summary', h.counts?.consoleErrors === 1 && h.counts?.pageErrors === 1 && h.counts?.httpErrors === 1 && h.load?.loadMs > 0 && h.accessibility?.rulesBroken >= 3 && !!h.conditions && summary.includes(`- Page health: ${h.line}`), JSON.stringify(h).slice(0, 600));
  check('...and network.json keeps its shape, from the same watching', Array.isArray(net.consoleErrors) && net.consoleErrors[0]?.includes('BOOM-console') && net.pageErrors?.[0]?.includes('BOOM-uncaught') && net.httpErrors?.[0]?.status === 404 && net.failedRequests?.length === 1 && !!net.failedRequests[0].error && net.errorsCausedByBlocking === 0, JSON.stringify(net).slice(0, 500));
  const plain = path.join(tmp, 'batch-off');
  await run0(process.execPath, [path.join(here, 'capture.mjs')], { env: { ...process.env, JOB_JSON: JSON.stringify({ ...job, health: undefined }), RUN_LABEL: 'health-off', OUT_DIR: plain }, cwd: here }).catch((e) => console.log(String(e.stderr || e).slice(0, 400)));
  check('a job that does not ask gets none', !(await walk(plain)).some((f) => /health\.json$/.test(f)) && (await walk(plain)).some((f) => /network\.json$/.test(f)));
} else {
  const { runMachineJob } = await import('./capture-machine.mjs');
  const batch = path.join(tmp, 'batch');
  await runMachineJob({ os: 'windows', url: `${base}/broken`, devices: ['desktop', 'laptop'], health: true, fullpage: false, steps: [{ action: 'goto', url: `${base}/` }] }, { outDir: batch, label: 'health-test' }).catch((e) => console.log(String(e.message || e)));
  const manifest = JSON.parse((await read(path.join(batch, 'manifest.json')) || '{}').toString());
  const got = [];
  for (const v of manifest.variants || []) got.push({ h: JSON.parse(((await read(path.join(batch, v.dir, 'health.json'))) || '{}').toString()), summary: ((await read(path.join(batch, v.dir, 'summary.md'))) || '').toString(), files: (await walk(path.join(batch, v.dir))).map((f) => path.relative(path.join(batch, v.dir), f).replace(/\\/g, '/')) });
  check('a Windows batch job with "health": true writes one health.json per page and PC, the second PC included', got.length === 2 && got.every((g) => g.h.counts?.consoleErrors === 1 && g.h.counts?.httpErrors === 1 && g.h.load?.loadMs > 0 && g.h.accessibility?.rulesBroken >= 3 && g.summary.includes(`- Page health: ${g.h.line}`)), JSON.stringify(got.map((g) => g.h.line || g.summary)).slice(0, 700));
  check('...and a step keeps its own report beside its picture', got.every((g) => g.files.includes('steps/01-health.json')), JSON.stringify(got.map((g) => g.files)).slice(0, 400));
}

server.close();
if (failures) { console.log(`\n${failures} check(s) failed`); process.exit(1); }
console.log('\nall checks passed');
await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
process.exit(0);
