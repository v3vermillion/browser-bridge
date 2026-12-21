#!/usr/bin/env node
// Proof that signing in leaks nothing (docs/signin.md).
//
// A small sign-in site runs on this machine. Two sessions sign in to it with two different made-up sets of
// values (same lengths). Then:
//   1. every file either session produced, and every line it logged, is searched for the values in every form
//      they could take (plain, URL-encoded, JSON-escaped, base64) - also the text inside the printed PDF;
//   2. the pictures of the two sessions are compared: if they are identical, no picture can depend on the
//      value, so no picture can reveal it;
//   3. a saved sign-in is checked to be unreadable without its key, to bring the sign-in back in a new session
//      with it, and to be refused with the wrong key.
// On Windows this runs in real Edge; elsewhere in Chromium.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const SETS = {
  A: { user: 'ada.lovelace@example.org', pass: 'Quartz-Heron-58!x', token: 'tokA' + 'k3J9xQ2mZ7', key: 'state-key-for-tests-000001' },
  B: { user: 'bob.babbage4@example.net', pass: 'Violet-Otter-31?z', token: 'tokB' + 'w8L4cR6nY1', key: 'state-key-for-tests-000001' },
};

// ---------------------------------------------------------------------------------------------- the site
function site(set) {
  const pageHtml = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title><style>body{font:18px Arial,sans-serif;margin:40px}input{font:18px Arial;padding:6px;margin:6px 0;display:block;width:320px}#hello{font-size:22px}</style></head><body>${body}</body></html>`;
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const signedIn = (req.headers.cookie || '').includes(`sid=${set.token}`);
    const send = (code, html, headers = {}) => { res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...headers }); res.end(html); };
    if (u.pathname === '/login' && req.method === 'GET') return send(200, pageHtml('Sign in', `<h1>Sign in</h1><form method="post" action="/login"><label>Email <input id="user" name="username" autocomplete="username"></label><label>Password <input id="pw" name="password" type="password" autocomplete="current-password"></label><button>Sign in</button></form><p id="msg">${u.searchParams.get('e') ? 'Wrong email or password.' : ''}</p>`));
    if (u.pathname === '/login' && req.method === 'POST') {
      let body = '';
      req.on('data', (d) => { body += d; });
      req.on('end', () => {
        const f = new URLSearchParams(body);
        if (f.get('username') === set.user && f.get('password') === set.pass) return send(303, '', { Location: '/account', 'Set-Cookie': [`sid=${set.token}; Path=/; HttpOnly`, `readable=${set.token}-readable; Path=/`] });
        return send(303, '', { Location: '/login?e=1' });
      });
      return;
    }
    // The account page shows the name back, as sites do: as text, and in a field.
    if (u.pathname === '/links') return send(200, pageHtml('Links', `<h1>Links</h1><p><a id="tok" href="/share/${set.token}-readable">Your share link</a></p>`));
    if (u.pathname === '/account') return signedIn ? send(200, pageHtml('Your account', `<h1>Your account</h1><p id="hello">Signed in as ${set.user}</p><label>Contact email <input id="email" value="${set.user}"></label><p>Orders: 3</p><script>localStorage.setItem('seen','yes')</script>`)) : send(303, '', { Location: '/login' });
    // Name first, password on the next screen.
    if (u.pathname === '/step1') return send(200, pageHtml('Sign in', `<h1>Sign in</h1><form method="get" action="/step2"><label>Email <input id="user" name="who" type="email"></label><button>Next</button></form>`));
    if (u.pathname === '/step2') return send(200, pageHtml('Sign in', `<h1>Password</h1><form method="post" action="/login"><input type="hidden" name="username" value="${set.user}"><label>Password <input id="pw" name="password" type="password"></label><button>Sign in</button></form>`));
    send(404, pageHtml('Not found', 'Not found'));
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ server, base: `http://127.0.0.1:${server.address().port}` })));
}

// ---------------------------------------------------------------------------------------------- one session
// Runs in a child process so that everything it logs can be captured and searched.
async function child() {
  const which = process.env.SIGNIN_SET, set = SETS[which], out = process.env.SIGNIN_OUT, role = process.env.SIGNIN_ROLE;
  const { server, base } = await site(set);
  const { startLocal } = await import('./session.mjs');
  const { onWindows } = await import('./windows.mjs');
  const facts = {};
  const start = (url, extra = {}) => startLocal({
    url: base + url, outDir: out, ...(onWindows ? { os: 'windows', device: 'desktop' } : { browser: 'chromium', device: 'desktop', detail: 1 }),
    secrets: { values: { SITE_USER: set.user, SITE_PASS: set.pass, OTHER_PASS: 'not-for-this-site-9' }, sites: { SITE: ['127.0.0.1'], OTHER: ['example.org'] } },
    stateKey: process.env.SIGNIN_KEY || set.key, ...extra,
  });
  let seq = 0;
  let s;
  const run = async (c) => { const r = await s.execute({ ...c, seq: ++seq }); console.log(`step ${seq} ${c.action} ${r.ok ? 'ok' : 'error: ' + r.error}`); facts[`${seq}-${c.action}`] = r; return r; };
  const value = (script) => s.page().evaluate(script);

  if (role === 'signin') {
    s = await start('/login');
    let r = await run({ action: 'type', selector: '#pw', value: 'typed-in-plain-text' });
    facts.plainRefused = !r.ok;
    r = await run({ action: 'type', selector: '#pw', secret: 'OTHER_PASS' });
    facts.otherSiteRefused = !r.ok && /may only be typed on/.test(r.error || '');
    r = await run({ action: 'signin', name: 'SITE', submit: 0 });
    facts.typedNotSent = r.ok && /not sent/.test(r.signin?.note || '');
    await s.page().locator('h1').click();   // no caret in the picture
    r = await run({ action: 'zoom', selector: 'form' });
    facts.formPicture = path.join(out, String(seq).padStart(4, '0'), 'zoom.jpg');
    r = await run({ action: 'signin', name: 'SITE' });
    facts.signedIn = r.ok && (await value('location.pathname')) === '/account' && r.signin?.passwordFieldStillShown === false;
    facts.signinResult = r.signin;
    r = await run({ action: 'observe' });
    facts.accountPicture = path.join(out, String(seq).padStart(4, '0'), 'shot.jpg');
    facts.accountPublished = r.ok && !r.withheld && r.files.includes('shot.jpg');
    facts.greetingIsDots = (await value(`getComputedStyle(document.querySelector('#hello span[data-bridge-secret]')).webkitTextSecurity`)) === 'disc';
    facts.fieldIsDots = (await value(`getComputedStyle(document.querySelector('#email')).webkitTextSecurity`)) === 'disc';
    r = await run({ action: 'zoom', selector: '#hello' });
    facts.greetingPicture = path.join(out, String(seq).padStart(4, '0'), 'zoom.jpg');
    // A script could hand the value back in a form nothing recognises (here: backwards), so once a session has
    // signed in it runs no script from a command.
    r = await run({ action: 'evaluate', script: `[[...document.querySelector('#email').value].reverse().join(''), document.cookie]` });
    facts.evaluateRefused = !r.ok && /secret has been typed/.test(r.error || '') && !('value' in r);
    r = await run({ action: 'inject', css: '[data-bridge-secret]{-webkit-text-security:none !important}' });
    facts.cssRefused = !r.ok && /secret has been typed/.test(r.error || '');
    // Text results name the value and the sign-in cookie only by their labels.
    r = await run({ action: 'analyze', what: ['meta', 'links'] });
    const told = JSON.stringify([await s.pageText(), (await run({ action: 'observe' })).elements]);
    facts.textScrubbed = told.includes('[secret SITE_USER]') && !told.includes(set.user);
    await run({ action: 'inspect', selector: '#hello' });
    await run({ action: 'watch', ms: 500 });
    r = await run({ action: 'fullpage' });
    facts.fullPicture = path.join(out, String(seq).padStart(4, '0'), 'full.jpg');
    r = await run({ action: 'print', headers: 0 });
    if (r.ok) { facts.printPdf = path.join(out, String(seq).padStart(4, '0'), 'print.pdf'); facts.printPicture = path.join(out, String(seq).padStart(4, '0'), 'print', 'page-01.jpg'); }
    if (onWindows) { r = await run({ action: 'screen' }); facts.screenOk = r.ok && r.files.includes('screen.jpg'); }
    // A page whose link carries the sign-in cookie in its address: text results name it only by a label, and
    // the PDF (which keeps the address behind every link) is not published.
    await run({ action: 'goto', url: base + '/links' });
    const links = JSON.stringify((await run({ action: 'observe' })).elements);
    facts.cookieScrubbed = links.includes('[sign-in data]') && !links.includes(set.token);
    r = await run({ action: 'print', headers: 0 });
    facts.linkPdfWithheld = r.ok && /not published/.test(r.pdfWithheld || '') && !r.files.some((f) => /\.pdf$/.test(f)) && r.files.some((f) => /page-01\.jpg$/.test(f)) && !(await fs.stat(path.join(out, String(seq).padStart(4, '0'), 'print.pdf')).then(() => true, () => false));
    await run({ action: 'goto', url: base + '/account' });
    r = await run({ action: 'save-signin', name: 'SITE' });
    facts.saved = r.ok && r.signin?.saved === true;
    // The name asked first, the password on the next screen.
    await run({ action: 'goto', url: base + '/step1' });
    r = await run({ action: 'signin', name: 'SITE' });
    facts.twoStep = r.ok && (await value('location.pathname')) === '/account';
    // A secret that ends up in the address can't be drawn as dots: pictures are withheld.
    await run({ action: 'goto', url: base + '/step1' });
    await run({ action: 'type', selector: '#user', secret: 'SITE_USER', submit: true });
    r = await run({ action: 'observe' });
    facts.addressWithheld = r.ok && !!r.withheld && !r.files.some((f) => /\.(jpg|png)$/.test(f));
  } else {
    // A later session: no typing, only the saved sign-in.
    s = await start('/account', { signin: 'SITE' });
    const r = await run({ action: 'observe' });
    facts.restored = r.savedSignin;
    facts.path = await value('location.pathname');
    facts.storage = await value(`localStorage.getItem('seen')`);
  }
  await s.close();
  server.close();
  await fs.writeFile(path.join(out, '..', `facts-${which}-${role}-${process.env.SIGNIN_TAG || ''}.private.json`), JSON.stringify(facts));
  process.exit(0);
}

// ---------------------------------------------------------------------------------------------- the checks
async function main() {
  let failures = 0;
  const check = (name, cond, detail = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond || !detail ? '' : `  (${detail})`}`); if (!cond) failures++; };
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-signin-test-'));
  const runChild = (which, role, env = {}) => new Promise((ok) => {
    const out = path.join(root, `${which}-${role}${env.SIGNIN_TAG || ''}`, 'out');
    const p = spawn(process.execPath, [fileURLToPath(import.meta.url)], { cwd: here, env: { ...process.env, GITHUB_ACTIONS: '', GITHUB_ENV: '', SIGNIN_CHILD: '1', SIGNIN_SET: which, SIGNIN_ROLE: role, SIGNIN_OUT: out, BRIDGE_SIGNIN_DIR: path.join(root, `saved-${which}`), ...env } });
    let log = '';
    p.stdout.on('data', (d) => { log += d; });
    p.stderr.on('data', (d) => { log += d; });
    p.on('close', async (code) => {
      let facts = {};
      try { facts = JSON.parse(await fs.readFile(path.join(out, '..', `facts-${which}-${role}-${env.SIGNIN_TAG || ''}.private.json`), 'utf8')); } catch {}
      ok({ code, log, out, facts });
    });
  });

  const [a, b] = await Promise.all([runChild('A', 'signin'), runChild('B', 'signin')]);
  if (process.env.SHOW_LOG) console.log(a.log);
  check('both sessions ran to the end', a.code === 0 && b.code === 0, (a.code ? a.log : b.log).slice(-600));
  const f = a.facts;
  check('plain text is refused in the password field', f.plainRefused === true);
  check('a secret is refused on a site it is not listed for', f.otherSiteRefused === true);
  check('signin can type without sending (submit=0)', f.typedNotSent === true);
  check('signin NAME signs in (the form is sent, the account page opens)', f.signedIn === true, JSON.stringify(f.signinResult));
  check('the result names the secrets, never their values', JSON.stringify(f.signinResult || {}).includes('[secret SITE_PASS]') || (f.signinResult?.steps || []).some((x) => /SITE_PASS/.test(x)), JSON.stringify(f.signinResult));
  check('where the page shows the name back as text, it is drawn as dots', f.greetingIsDots === true);
  check('where the page shows it in another field, that field is drawn as dots', f.fieldIsDots === true);
  check('...so the picture of the signed-in page is published, not withheld', f.accountPublished === true);
  check('after signing in, a script from a command is refused (it could return the value in a form nothing recognises)', f.evaluateRefused === true && f.cssRefused === true);
  check('text results say [secret NAME], not the value', f.textScrubbed === true);
  check('...and [sign-in data] where a link carries the sign-in cookie, not a value someone could sign in with', f.cookieScrubbed === true);
  check('a PDF of that page (it would keep the link\'s address) is not published; the pictures of its pages are', f.linkPdfWithheld === true);
  check('a sign-in that asks for the name first and the password next works', f.twoStep === true);
  check('a secret that ends up in the address: pictures withheld', f.addressWithheld === true);
  if (process.platform === 'win32') check('whole-screen picture taken while signed in', f.screenOk === true);

  // 1. Search everything the sessions produced and logged.
  const forms = (v) => [...new Set([v, encodeURIComponent(v), JSON.stringify(v).slice(1, -1), Buffer.from(v).toString('base64'), Buffer.from(v).toString('base64url'), Buffer.from(v).toString('hex')])];
  const needles = (set) => [set.user, set.pass, set.token].flatMap(forms).map((x) => Buffer.from(x));
  const require = createRequire(import.meta.url);
  const pdfText = async (file) => {
    const pdfjs = await import(require.resolve('pdfjs-dist/legacy/build/pdf.mjs').replace(/^([A-Za-z]:)/, 'file:///$1').replace(/\\/g, '/'));
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await fs.readFile(file)), useSystemFonts: true }).promise;
    let t = '';
    for (let i = 1; i <= doc.numPages; i++) t += (await (await doc.getPage(i)).getTextContent()).items.map((x) => x.str).join(' ') + '\n';
    return t;
  };
  for (const [run, set] of [[a, SETS.A], [b, SETS.B]]) {
    const found = [];
    let files = 0;
    const walk = async (d) => {
      for (const e of await fs.readdir(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) { await walk(p); continue; }
        files++;
        const buf = await fs.readFile(p);
        for (const n of needles(set)) if (buf.includes(n)) found.push(`${path.relative(run.out, p)}`);
        if (/\.pdf$/.test(e.name)) { const t = await pdfText(p); for (const v of [set.user, set.pass]) if (t.includes(v)) found.push(`${path.relative(run.out, p)} (text inside the PDF)`); }
      }
    };
    await walk(run.out);
    check(`session ${set === SETS.A ? 'A' : 'B'}: none of its ${files} result files contains a value, in any encoding`, files > 15 && found.length === 0, [...new Set(found)].join(', '));
    const inLog = needles(set).filter((n) => Buffer.from(run.log).includes(n)).length;
    check(`session ${set === SETS.A ? 'A' : 'B'}: nothing it logged contains a value`, run.log.length > 100 && inLog === 0);
  }
  check('the printed PDF was among the files searched', !!f.printPdf);

  // 2. Two different sets of values give identical pictures.
  const sha = async (p) => crypto.createHash('sha256').update(await fs.readFile(p)).digest('hex');
  for (const [name, key] of [['the sign-in form with both values typed', 'formPicture'], ['the greeting that shows the name back', 'greetingPicture'], ['the signed-in page', 'accountPicture'], ['the full-page picture', 'fullPicture'], ['the printed page', 'printPicture']]) {
    if (!a.facts[key] || !b.facts[key]) { check(`identical pictures for different values: ${name}`, false, 'picture missing'); continue; }
    check(`identical pictures for different values: ${name}`, (await sha(a.facts[key])) === (await sha(b.facts[key])));
  }

  // 3. The saved sign-in.
  check('save-signin stores the sign-in', f.saved === true);
  const sealedFile = path.join(root, 'saved-A', 'SITE.sealed');
  const sealed = await fs.readFile(sealedFile).catch(() => Buffer.alloc(0));
  check('the saved sign-in is not readable: no cookie, name or value in the file', sealed.length > 60 && ![...needles(SETS.A), Buffer.from('cookies'), Buffer.from('127.0.0.1')].some((n) => sealed.includes(n)));
  check('nothing about the saved sign-in is among the published results', !(await fs.readdir(a.out, { recursive: true })).some((x) => /sealed/.test(String(x))));
  const again = await runChild('A', 'restore');
  check('a new session with the saved sign-in is signed in without typing anything', again.code === 0 && again.facts.path === '/account' && again.facts.restored?.restored === true && again.facts.storage === 'yes', JSON.stringify(again.facts) + again.log.slice(-300));
  const wrong = await runChild('A', 'restore', { SIGNIN_KEY: 'a-different-key-0000000001', SIGNIN_TAG: 'wrongkey' });
  check('with the wrong key it is not restored, and the session says why', wrong.facts.path === '/login' && wrong.facts.restored?.restored === false && /decrypt/.test(wrong.facts.restored?.why || ''), JSON.stringify(wrong.facts));
  await fs.rm(sealedFile, { force: true });
  const gone = await runChild('A', 'restore', { SIGNIN_TAG: 'deleted' });
  check('once deleted, the next session is signed out', gone.facts.path === '/login' && gone.facts.restored?.restored === false, JSON.stringify(gone.facts));

  // 4. No workflow that outsiders can trigger is given secrets or saved sign-ins.
  const wfDir = path.join(here, '..', '.github', 'workflows');
  const bad = [];
  for (const name of await fs.readdir(wfDir)) {
    const text = await fs.readFile(path.join(wfDir, name), 'utf8');
    // A secret anywhere in an expression counts, unless that expression hands it over only when the run was
    // not started by a pull request (github.event_name != 'pull_request' && secrets.NAME).
    const code = text.replace(/^\s*#.*$/gm, '').replace(/github\.event_name != 'pull_request' && secrets\.\w+/g, 'guarded');
    const usesSecrets = /\bsecrets\.(?!GITHUB_TOKEN)\w|toJSON\(secrets\)|bridge-signin/i.test(code);
    const outsiders = /^\s*(pull_request|pull_request_target|issue_comment|issues|fork|workflow_run|discussion\w*)\s*:/m.test(text) || /^on:\s*\[?[^\n]*(pull_request|issue_comment)/m.test(text);
    if (usesSecrets && outsiders) bad.push(name);
    if (/pull_request_target/.test(text)) bad.push(`${name} (pull_request_target)`);
  }
  check('workflows that use secrets or saved sign-ins can only be started by people with write access', bad.length === 0, bad.join(', '));

  if (process.env.SHOW_IMAGES) {
    for (const [label, file] of [['signin-form', f.formPicture], ['signin-account', f.accountPicture], ['signin-greeting', f.greetingPicture], ['signin-print', f.printPicture]]) {
      if (!file) continue;
      const b64 = (await fs.readFile(file)).toString('base64');
      for (let i = 0; i < b64.length; i += 60000) console.log(`IMG ${label} ${b64.slice(i, i + 60000)}`);
      console.log(`IMGEND ${label}`);
    }
  }
  console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
  process.exit(failures ? 1 : 0);
}

if (process.env.SIGNIN_CHILD) child().catch((e) => { console.error(String(e.stack || e)); process.exit(1); });
else main();
