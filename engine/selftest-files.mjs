#!/usr/bin/env node
// Self-test for files in and out (files.mjs, docs/files.md), against a local page and server whose files are
// known in advance (test-pages/files). No network.
//
//   out   a served file, an "attachment", a file the page makes itself, one opened in a new window, one that
//         starts late, one that arrives slowly, one too large to return, one with an awkward name, two of the
//         same name; an address that is a file; a file of the machine (never returned)
//   in    a file field, its label, a button that opens a file chooser, a chooser the page already opened, an area
//         that holds a field, an area that only takes dropped files; what is refused (paths on the machine)
//   signed in   a download in a signed-in session is described but not published; a private session returns it
//
//   node selftest-files.mjs      (BROWSER=webkit|firefox for another Linux browser; on Windows: real Edge;
//                                 FILES_OS=windows elsewhere: the Windows path with a stand-in for Edge)
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Downloads, kindOf, safeName, readUploads, LIMITS } from './files.mjs';
import { startLocal } from './session.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const run0 = promisify(execFile);
const pages = path.join(here, 'test-pages', 'files');
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-files-test-'));
const onWindows = process.platform === 'win32' || process.env.FILES_OS === 'windows';   // off Windows: the same path with a stand-in for Edge
const browserName = onWindows ? 'edge' : process.env.BROWSER || 'chromium';
let failures = 0;
const check = (name, cond, detail = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail ? `  (${String(detail).slice(0, 600)})` : ''}`); if (!cond) failures++; };
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const read = (p) => fs.readFile(p).catch(() => null);
const walk = async (d) => { const out = []; for (const e of await fs.readdir(d, { withFileTypes: true }).catch(() => [])) { const p = path.join(d, e.name); if (e.isDirectory()) out.push(...await walk(p)); else out.push(p); } return out; };

// ---------------------------------------------------------------------------- the site
const PASSWORD = 'Marble-Finch-27!q', EXPORT_MARK = 'ACCOUNT-EXPORT-9f3k2', TOKEN = 'sess' + 'Kq7Zx2Lm9Wv4Tn';
const zip = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('not a real archive, but it begins like one'), Buffer.alloc(300, 7)]);
const big = Buffer.alloc(LIMITS.download + 1024 * 1024, 0x61);
const html = (t, b) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${t}</title></head><body style="font:18px Arial;margin:40px">${b}</body></html>`;
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const send = (code, body, headers = {}) => { res.writeHead(code, { 'cache-control': 'no-store', ...headers }); res.end(body); };
  const signed = (req.headers.cookie || '').includes(`sid=${TOKEN}`);
  if (u.pathname === '/backup') return send(200, zip, { 'content-type': 'application/zip', 'content-disposition': 'attachment; filename="backup-2026.zip"' });
  if (u.pathname === '/big') return send(200, big, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="big.bin"' });
  if (u.pathname === '/odd') return send(200, 'odd\n', { 'content-type': 'text/plain', 'content-disposition': 'attachment; filename="..\\\\..\\\\evil: <name>?.txt"' });
  if (u.pathname === '/slow') {
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="slow.bin"', 'content-length': 4000 });
    for (let i = 0; i < 4; i++) { res.write(Buffer.alloc(1000, 0x62)); await new Promise((r) => setTimeout(r, Number(u.searchParams.get('wait')) || 900)); }
    return res.end();
  }
  // A page that sends a file to its server, and the server's side of it.
  if (u.pathname === '/send') return send(200, html('Send a file', '<h1>Send a file</h1><form method="post" action="/receive" enctype="multipart/form-data"><input type="file" id="tosend" name="f"><button id="sendit">Send</button></form>'), { 'content-type': 'text/html' });
  if (u.pathname === '/receive' && req.method === 'POST') {
    const parts = [];
    req.on('data', (d) => parts.push(d));
    req.on('end', () => { arrived.push(Buffer.concat(parts)); send(200, html('Received', `<h1 id="ok">Received ${Buffer.concat(parts).length} bytes</h1>`), { 'content-type': 'text/html' }); });
    return;
  }
  if (u.pathname === '/login' && req.method === 'GET') return send(200, html('Sign in', '<h1>Sign in</h1><form method="post" action="/login"><label>Password <input id="pw" name="password" type="password"></label><button id="go">Sign in</button></form>'), { 'content-type': 'text/html' });
  if (u.pathname === '/login' && req.method === 'POST') {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => (new URLSearchParams(body).get('password') === PASSWORD ? send(303, '', { location: '/account', 'set-cookie': `sid=${TOKEN}; Path=/; HttpOnly` }) : send(303, '', { location: '/login' })));
    return;
  }
  if (u.pathname === '/account') return send(200, html('Account', signed ? '<h1>Account</h1><a id="export" href="/export">Export my data</a> <a id="leaky" href="/leaky">Export with my password in it</a>' : '<h1>Not signed in</h1>'), { 'content-type': 'text/html' });
  if (u.pathname === '/export') return signed ? send(200, `id,email\n1,someone@example.org\n${EXPORT_MARK}\n`, { 'content-type': 'text/csv', 'content-disposition': 'attachment; filename="my-data.csv"' }) : send(403, 'no');
  if (u.pathname === '/leaky') return signed ? send(200, `password=${PASSWORD}\n${EXPORT_MARK}\n`, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="settings.bin"' }) : send(403, 'no');
  const name = u.pathname === '/' ? 'index.html' : path.basename(u.pathname);
  const data = await read(path.join(pages, name));
  if (!data) return send(404, 'not found');
  send(200, data, { 'content-type': { '.html': 'text/html; charset=utf-8', '.csv': 'text/csv', '.pdf': 'application/pdf', '.png': 'image/png' }[path.extname(name)] || 'application/octet-stream' });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const host = '127.0.0.1';

// ---------------------------------------------------------------------------- names and kinds
{
  const taken = new Set();
  const names = ['..\\..\\evil: <name>?.txt', '../../../etc/passwd', '.htaccess', 'CON.txt', '   ', 'a'.repeat(300) + '.csv', 'report.csv', 'Report.CSV', 'x\u0000y.txt'].map((n) => safeName(n, taken));
  check('a file name from a site becomes a plain name: no folders, not hidden, nothing Windows reserves', names.every((n) => /^[^\\/<>:"|?*\u0000-\u001f]+$/.test(n) && !n.startsWith('.') && n.length <= 120 && n !== 'CON.txt'), names.join(' | '));
  check('...and two files of the same name do not overwrite each other', new Set(names.map((n) => n.toLowerCase())).size === names.length, names.join(' | '));
  const k = (bytes, name) => kindOf(Buffer.from(bytes), name);
  check('what a file is comes from its bytes, not its name', k('%PDF-1.7 ...', 'holiday.jpg') === 'PDF document' && k([0x50, 0x4b, 3, 4, 0, 0], 'x.docx').startsWith('Word document') && k([0x50, 0x4b, 3, 4], 'x.bin') === 'ZIP archive' && k([0x1f, 0x8b, 8], 'a.tar.gz') === 'gzip archive'
    && k('id,name\n1,Ada\n', 'a.csv') === 'CSV table' && k('{"a":1}', 'data') .startsWith('JSON data') && k([0, 1, 2, 3, 0xff], 'x.txt') === 'binary data' && k('', 'x') === 'empty file' && k('plain words', 'readme') === 'text',
    [k('%PDF-1.7 ...', 'holiday.jpg'), k([0x50, 0x4b, 3, 4, 0, 0], 'x.docx'), k('id,name\n1,Ada\n', 'a.csv'), k('{"a":1}', 'data'), k([0, 1, 2, 3, 0xff], 'x.txt')].join(' | '));

  // A file of the machine is never returned, whatever led the browser to "download" it.
  const own = path.join(tmp, 'machine.txt');
  await fs.writeFile(own, 'a file of this machine');
  const d = new Downloads();
  d.add({ name: 'config', from: 'file:///home/runner/work/repo/.git/config', file: own });
  const got = await d.collect(path.join(tmp, 'unit'));
  check('a file of the machine itself is never returned as a download', got.list.length === 1 && /file of the machine/.test(got.list[0].notReturned || '') && !got.files.length && !(await walk(path.join(tmp, 'unit'))).length, JSON.stringify(got));
  check('a step without a download waits for nothing', await new Downloads().collect(tmp) === null);

  const refused = [];
  for (const bad of ['/etc/hostname', 'C:\\Users\\runneradmin\\secret.txt', '../.git/config', 'files/../../.git/config', 'file:///etc/hostname', 'up/1/../../x', 'files/.', '.git/config']) {
    refused.push(await readUploads([bad], async () => Buffer.from('should never be read')).then(() => `${bad}: READ`, (e) => (/not a path on the machine/.test(e.message) ? 'refused' : `${bad}: ${e.message}`)));
  }
  check('a file to upload is never a path on the machine that runs the browser (8 ways tried)', refused.every((r) => r === 'refused'), refused.filter((r) => r !== 'refused').join(' | '));
  const tooMany = await readUploads(Array(LIMITS.uploadFiles + 1).fill('files/a.txt'), async () => Buffer.from('x')).then(() => 'read', (e) => e.message);
  const tooBig = await readUploads(['files/a.bin'], async () => Buffer.alloc(LIMITS.upload + 1)).then(() => 'read', (e) => e.message);
  check('too many or too large files to upload are refused with the limit', /At most/.test(tooMany) && /larger than/.test(tooBig), `${tooMany} | ${tooBig}`);
}

// ---------------------------------------------------------------------------- a session
const sent = path.join(tmp, 'sent');
await fs.mkdir(sent, { recursive: true });
for (const f of ['dot.png', 'report.csv', 'sample.pdf']) await fs.copyFile(path.join(pages, f), path.join(sent, f));
await fs.writeFile(path.join(sent, 'notes.txt'), 'second file\n');
const kind = onWindows ? { os: 'windows', device: 'desktop' } : { browser: browserName, device: 'desktop' };
let seq = 0, s = null, out = null;
const arrived = [];   // what the test server was sent
const open = async (name, url, extra = {}) => {
  out = path.join(tmp, name); seq = 0;
  s = await startLocal({ url, outDir: out, filesDir: sent, detail: 1, ...kind, ...extra });
};
const run = async (c) => s.execute({ ...c, seq: ++seq });
const dirOf = (r) => path.join(out, String(r.seq).padStart(4, '0'));
const returned = async (r, i = 0) => (r.downloads && r.downloads[i] && r.downloads[i].file ? read(path.join(dirOf(r), r.downloads[i].file)) : null);
const text = async (id) => s.page().locator(`#${id}`).innerText();

console.log(`files in and out, in ${process.platform === 'win32' ? 'real Edge on Windows' : onWindows ? 'the Windows path with a stand-in for Edge' : browserName}; results in ${tmp}`);
await open('plain', `${base}/`);
try {
  // ---- out
  let r = await run({ action: 'click', selector: '#served' });
  let data = await returned(r);
  const csv = await read(path.join(pages, 'report.csv'));
  check('a file the page links to for download is caught and returned, byte for byte', r.ok && data && data.equals(csv) && r.downloads[0].name === 'report.csv' && r.downloads[0].bytes === csv.length && r.downloads[0].sha256 === sha(csv) && r.files.includes('downloads/report.csv'), JSON.stringify(r.downloads || r.error));
  check('...described by what its bytes are, and where it came from', r.downloads && r.downloads[0].type === 'CSV table' && r.downloads[0].from === `${base}/report.csv`, JSON.stringify(r.downloads));
  check('...and the step still shows the window', r.files.includes('shot.jpg') && /Files in and out/.test(r.title || ''), JSON.stringify(r.files));

  r = await run({ action: 'click', selector: '#attach' });
  data = await returned(r);
  check('a file the server sends as an attachment is caught under the name the server gave it', data && data.equals(zip) && r.downloads[0].name === 'backup-2026.zip' && r.downloads[0].type === 'ZIP archive', JSON.stringify(r.downloads || r.error));

  r = await run({ action: 'click', selector: '#made' });
  data = await returned(r);
  check('a file the page makes itself (an export built in the browser) is caught', data && JSON.parse(data.toString()).made === 'by the page' && /made by the page itself/.test(r.downloads[0].from) && r.downloads[0].type === 'JSON data', JSON.stringify(r.downloads || r.error));

  r = await run({ action: 'click', selector: '#newtab' });
  data = await returned(r);
  for (const until = Date.now() + 5000; s.page().context().pages().filter((p) => !/^edge:\/\//.test(p.url())).length > 1 && Date.now() < until;) await new Promise((ok) => setTimeout(ok, 250));
  // Edge's own Downloads panel counts as a page to the tool; it is not a window the page opened.
  const openNow = await Promise.all(s.page().context().pages().filter((p) => !/^edge:\/\//.test(p.url())).map(async (p) => `${p === s.page() ? 'the session\'s: ' : ''}"${p.url()}"${(await p.opener().catch(() => null)) ? ' (opened by a page)' : ''}`));
  check('a download that opens in a new window is caught, and the empty window it leaves is closed', data && data.equals(zip) && openNow.length === 1, `${JSON.stringify(r.downloads || r.error)}; windows open: ${openNow.join(', ')}`);
  if (process.platform === 'win32') {
    const panel = () => s.page().context().pages().filter((p) => /^edge:\/\/downloads-hub/.test(p.url())).length;
    const before = panel(), said = /Downloads panel/.test(r.downloadsPanel || '');
    await run({ action: 'click', selector: 'h1' });
    check('real Edge: its own Downloads panel is named in the result, and closed by the next step that acts on the page', before >= 1 && said && panel() === 0, `open before: ${before}, said: ${said}, open after: ${panel()}`);
  }

  r = await run({ action: 'click', selector: '#later' });
  const none = !r.downloads;
  r = await run({ action: 'wait', ms: 2600 });
  data = await returned(r);
  check('a download that starts after its step ended is returned with the next step', none && data && data.toString() === 'this one took its time\n', JSON.stringify(r.downloads || r.error));

  r = await run({ action: 'download', selector: '#later' });
  data = await returned(r);
  check('"download" clicks and waits for the file to start, so it comes back with that step', r.ok && data && data.toString() === 'this one took its time\n', JSON.stringify(r.downloads || r.error));
  r = await run({ action: 'download', selector: 'h1', wait: 2 });
  check('..."download" on something that downloads nothing says so, and names "save"', !r.ok && /Nothing started downloading within 2 s/.test(r.error) && /save/.test(r.error), r.error);

  r = await run({ action: 'click', selector: '#slow' });
  data = await returned(r);
  check('a step waits for a download that is still arriving', data && data.length === 4000, JSON.stringify(r.downloads || r.error));
  const patience = LIMITS.finishSeconds;
  LIMITS.finishSeconds = 1;
  r = await run({ action: 'click', selector: '#slower' });
  const still = r.downloads && r.downloads[0].state === 'still downloading' && !r.downloads[0].file;
  r = await run({ action: 'observe' });
  const again = r.downloads && r.downloads[0].state === 'still downloading' && r.ms < 4000;
  LIMITS.finishSeconds = patience;
  r = await run({ action: 'wait', ms: 7000 });
  data = await returned(r);
  check('...up to a limit: after that it is reported as still downloading, later steps are not held up, and it is returned when it has finished', still && again && data && data.length === 4000, `${still} ${again} ${JSON.stringify(r.downloads || r.error)}`);

  r = await run({ action: 'click', selector: '#big' });
  check('a file over the size limit is described (size, kind, checksum) and not returned, with the reason', r.downloads && r.downloads[0].bytes === big.length && r.downloads[0].sha256 === sha(big) && /returned up to 25\.0 MB/.test(r.downloads[0].notReturned || '') && !r.downloads[0].file && !(await walk(dirOf(r))).some((f) => /big/.test(f)), JSON.stringify(r.downloads || r.error));

  r = await run({ action: 'click', selector: '#odd' });
  // WebKit shows this one in the window (it does not take the header for an attachment): "save" then returns it.
  if (!r.downloads && r.shows) { r = await run({ action: 'save' }); await run({ action: 'goto', url: `${base}/index.html` }); }
  const listed = (await walk(dirOf(r))).map((f) => path.relative(dirOf(r), f).replace(/\\/g, '/'));
  check('an awkward file name cannot put a file anywhere but the step\'s downloads folder', r.downloads && r.downloads[0].file && /^downloads\/[^/\\]+\.txt$/.test(r.downloads[0].file) && listed.includes(r.downloads[0].file) && listed.every((f) => !f.split('/').includes('..')) && listed.filter((f) => f.startsWith('downloads/')).length === 1, `${JSON.stringify(r.downloads)} ${listed.join(', ')}`);

  r = await run({ action: 'click', selector: '#two' });
  const two = (r.downloads || []).filter((d) => d.file);
  if (two.length === 2) check('two downloads of the same name are both kept', two[0].file !== two[1].file && (await returned(r, 0)).toString() !== (await returned(r, 1)).toString(), JSON.stringify(r.downloads));
  else console.log(`NOTE  this browser let ${two.length} of two downloads started at once through (it asks a person before the second): ${JSON.stringify(r.downloads)}`);

  const before = (await run({ action: 'observe' })).url;
  r = await run({ action: 'goto', url: `${base}/backup` });
  data = await returned(r);
  check('going to an address that is a file returns the file and leaves the window where it was', r.ok && data && data.equals(zip) && r.url === before && /is a file, not a page/.test(r.note || ''), JSON.stringify({ e: r.error, d: r.downloads, u: r.url, n: r.note }));

  const pdf = await read(path.join(pages, 'sample.pdf'));
  r = await run({ action: 'download', url: `${base}/sample.pdf` });
  data = await returned(r);
  check('"download <address>" fetches a file with the browser\'s cookies without opening it', r.ok && data && data.equals(pdf) && r.downloads[0].type === 'PDF document' && /without opening it/.test(r.downloads[0].how || ''), JSON.stringify(r.downloads || r.error));
  r = await run({ action: 'download', url: 'file:///etc/hostname' });
  check('..."download" takes no address of a file on the machine', !r.ok && /web address/.test(r.error) && !r.downloads, r.error);
  r = await run({ action: 'save' });
  check('"save" on a web page says what it is for', !r.ok && /This is a web page/.test(r.error), r.error);

  // A plain link to a PDF: some browsers download it, some show it in their own viewer. Both must end with the file.
  r = await run({ action: 'click', selector: '#pdf', waitMs: 1500 });
  if (r.downloads && r.downloads[0] && r.downloads[0].file) {
    data = await returned(r);
    check('a plain link to a PDF: this browser downloads it, and it is returned', data && data.equals(pdf), JSON.stringify(r.downloads));
  } else {
    check('a plain link to a PDF: this browser shows it in the window, and the result says so and names "save"', r.shows && /pdf/i.test(r.shows.type) && /save/.test(r.shows.note), JSON.stringify({ shows: r.shows, url: r.url, error: r.error }));
    r = await run({ action: 'save' });
    data = await returned(r);
    check('..."save" returns the PDF the window shows, byte for byte', r.ok && data && data.equals(pdf) && r.downloads[0].name === 'sample.pdf', JSON.stringify(r.downloads || r.error));
  }
  await run({ action: 'goto', url: `${base}/` });
  // "download" on that link returns the file whichever of the two this browser does.
  r = await run({ action: 'download', selector: '#pdf' });
  data = await returned(r);
  check('"download" on a link the browser may show in the window returns the file either way, and says how', r.ok && data && data.equals(pdf) && (!/sample\.pdf$/.test(s.page().url()) || /showed the file in the window/.test(r.downloads[0].how || '')), JSON.stringify(r.downloads || r.error));
  await run({ action: 'goto', url: `${base}/` });

  // ---- in
  const png = await read(path.join(pages, 'dot.png'));
  r = await run({ action: 'upload', selector: '#one', files: ['files/dot.png'] });
  check('a file goes into a file field, and the page receives its name, size, type and bytes', r.ok && (await text('got')).startsWith(`dot.png | ${png.length} bytes | image/png | `) && r.upload.received[0].bytes === png.length && r.upload.how === 'the file field' && /input#one \("One picture/.test(r.upload.into), JSON.stringify(r.upload || r.error));
  r = await run({ action: 'upload', text: 'One picture', files: ['up/7/report.csv'] });
  check('...through its label too; a file the field does not ask for is put in, with a note that a person\'s chooser would hide it', r.ok && (await text('got')).startsWith(`report.csv | ${csv.length} bytes`) && r.upload.how === 'the file field behind this label' && /asks for "image\/\*"/.test(r.upload.note || ''), JSON.stringify(r.upload || r.error));
  r = await run({ action: 'upload', selector: '#many', files: ['files/dot.png', 'files/notes.txt'] });
  check('several files go into a field that takes several', r.ok && (await text('got2')).split('\n').length === 2 && r.upload.received.length === 2, JSON.stringify(r.upload || r.error));
  r = await run({ action: 'upload', selector: '#one', files: ['files/dot.png', 'files/notes.txt'] });
  check('...and are refused by a field that takes one', !r.ok && /takes one file, and 2 were given/.test(r.error), r.error);
  r = await run({ action: 'upload', files: ['files/dot.png'] });
  check('with several file fields and no target, the answer lists them', !r.ok && /has 4 file fields; say which: .*input#one.*input#many/.test(r.error), r.error);

  r = await run({ action: 'upload', selector: '#pick', files: ['files/notes.txt'] });
  check('a button that opens a file chooser: it is clicked and the chooser is answered', r.ok && (await text('got3')).startsWith('notes.txt | 12 bytes') && /file chooser that the target opened/.test(r.upload.how), JSON.stringify(r.upload || r.error));
  r = await run({ action: 'click', selector: '#pick' });
  check('a file chooser the page opens by itself is held, and the step says the page is waiting for a file', r.ok && r.fileChooser && /upload <file>/.test(r.fileChooser.note), JSON.stringify(r.fileChooser || r.error));
  r = await run({ action: 'upload', files: ['files/report.csv'] });
  check('..."upload <file>" then answers that chooser', r.ok && (await text('got3')).startsWith(`report.csv | ${csv.length} bytes`) && /chooser the page had opened/.test(r.upload.how), JSON.stringify(r.upload || r.error));

  r = await run({ action: 'upload', selector: '#zone', files: ['files/dot.png'] });
  check('an area that holds a file field takes the file through that field', r.ok && (await text('got4')).startsWith('dot.png') && /inside the target/.test(r.upload.how), JSON.stringify(r.upload || r.error));
  r = await run({ action: 'upload', selector: '#droponly', files: ['files/notes.txt'], timeoutMs: 1000 });
  check('an area that only takes dropped files: without drop=1 the answer says to add it', !r.ok && /drop=1/.test(r.error), r.error);
  r = await run({ action: 'upload', selector: '#droponly', files: ['files/notes.txt', 'files/dot.png'], drop: 1 });
  check('...with drop=1 the files are dropped on it, and the result says this is an approximation', r.ok && (await text('got4')).split('\n').length === 2 && (await text('got4')).startsWith('notes.txt | 12 bytes | text/plain | "second file."') && /dropped by script/.test(r.upload.approximation || ''), JSON.stringify(r.upload || r.error));

  r = await run({ action: 'upload', selector: '#one', files: [`${base}/sample.pdf`] });
  check('a web address can be given instead of a file', r.ok && (await text('got')).startsWith(`sample.pdf | ${pdf.length} bytes | application/pdf | "%PDF-1.4`), JSON.stringify(r.upload || r.error));
  const was = await text('got');
  const tries = [];
  for (const bad of ['/etc/hostname', 'file:///etc/hostname', '../../.git/config', 'files/../../.git/config', path.join(here, 'package.json')]) {
    r = await run({ action: 'upload', selector: '#one', files: [bad] });
    tries.push(!r.ok && /not a path on the machine/.test(r.error) ? 'refused' : `${bad}: ${r.error || 'UPLOADED'}`);
  }
  check('a path on the machine is refused as a file to upload, and the page receives nothing', tries.every((t) => t === 'refused') && await text('got') === was, tries.join(' | '));
  r = await run({ action: 'upload', selector: '#one', files: ['files/never-sent.txt'] });
  check('a file that was not sent is said to be missing', !r.ok && /was not sent/.test(r.error), r.error);
} finally { await s.close().catch(() => {}); }

// ---------------------------------------------------------------------------- signed in
// Sending a file to a site's server: blocked like every request that sends data, unless the session is started to
// really send. Either way the result says which of the two happened.
for (const allowed of [false, true]) {
  await open(`send-${allowed ? 'allowed' : 'blocked'}`, `${base}/send`, { blockWrites: !allowed });
  try {
    arrived.length = 0;
    let r = await run({ action: 'upload', selector: '#tosend', files: ['files/report.csv'] });
    r = await run({ action: 'click', selector: '#sendit', waitMs: 800 });
    if (!allowed) check('a page that sends the file to its server: the request is blocked by default, and the step says the file went nowhere', r.notSent && r.notSent.requests === 1 && /has not left the browser/.test(r.notSent.note) && /--allow-writes/.test(r.notSent.note) && arrived.length === 0, JSON.stringify(r.notSent || r.error));
    else check('...in a session started to really send, the server receives the file, and nothing is reported as blocked', !r.notSent && arrived.length === 1 && arrived[0].includes(await read(path.join(sent, 'report.csv'))) && /Received/.test(await text('ok')), `${arrived.length} ${JSON.stringify(r.notSent || r.error)}`);
  } finally { await s.close().catch(() => {}); }
}
kind.blockWrites = true;   // the engine keeps a session's settings for the next one in the same process

// A signed-in session's download is the account's own data. On the public channel it is described, not published;
// on the private channel it is returned, unless it holds the password or the sign-in itself in readable form.
for (const channel of ['git', 'relay']) {
  await open(`signed-${channel}`, `${base}/login`, { channel, secrets: { values: { SHOP_PASS: PASSWORD }, sites: { SHOP_PASS: [host] } } });
  try {
    await run({ action: 'type', selector: '#pw', secret: 'SHOP_PASS' });
    await run({ action: 'click', selector: '#go' });
    let r = await run({ action: 'download', selector: '#export' });
    const d = (r.downloads || [])[0] || {};
    const all = (await Promise.all((await walk(out)).map((f) => read(f)))).map((b) => b.toString('latin1')).join('\n');
    if (channel === 'git') {
      check('signed in, public results: a download is described (name, size, kind, checksum) but not published', r.ok && d.name === 'my-data.csv' && d.bytes > 0 && d.sha256 && !d.file && /signed in and its results are public/.test(d.notReturned || '') && /--private/.test(d.notReturned), JSON.stringify(r.downloads || r.error));
      check('...and nothing the session wrote holds its content', !all.includes(EXPORT_MARK) && !all.includes('someone@example.org'));
      r = await run({ action: 'download', url: `${base}/export` });
      check('..."download <address>" is held back the same way', r.ok && r.downloads && !r.downloads[0].file && !(await walk(dirOf(r))).some((f) => /downloads/.test(f)), JSON.stringify(r.downloads || r.error));
    } else {
      const data = await returned(r);
      check('signed in, private session: the download is returned', r.ok && data && data.toString().includes(EXPORT_MARK), JSON.stringify(r.downloads || r.error));
      if (!/\/account$/.test(s.page().url())) await run({ action: 'goto', url: `${base}/account` });   // where the browser showed the export in the window
      r = await run({ action: 'download', selector: '#leaky' });
      const l = (r.downloads || [])[0] || {};
      const now = (await Promise.all((await walk(out)).map((f) => read(f)))).map((b) => b.toString('latin1')).join('\n');
      check('...but not a file that holds the typed password in readable form', !l.file && /holds a secret/.test(l.notReturned || '') && !now.includes(PASSWORD), JSON.stringify(r.downloads || r.error));
    }
    check(`...the password is in nothing the ${channel === 'git' ? 'public' : 'private'} session wrote`, !all.includes(PASSWORD) && !all.includes(TOKEN));
  } finally { await s.close().catch(() => {}); }
}

// ---------------------------------------------------------------------------- a batch run's steps (Linux engines)
if (!onWindows) {
  const batch = path.join(tmp, 'batch');
  const job = { url: `${base}/`, preset: 'glance', browsers: [browserName], devices: ['desktop'], steps: [
    { action: 'click', selector: '#attach' },
    { action: 'download', selector: '#later' },
    { action: 'upload', selector: '#one', file: `${base}/dot.png` },
    { action: 'upload', selector: '#one', file: '/etc/hostname', optional: true },
    { action: 'screenshot', name: 'after' },
  ] };
  await run0(process.execPath, [path.join(here, 'capture.mjs')], { env: { ...process.env, JOB_JSON: JSON.stringify(job), RUN_LABEL: 'files-test', OUT_DIR: batch }, cwd: here }).catch((e) => console.log(String(e.stderr || e).slice(0, 400)));
  const manifest = JSON.parse((await read(path.join(batch, 'manifest.json')) || '{}').toString());
  const v = (manifest.variants || [])[0] || {};
  const dir = path.join(batch, v.dir || 'x');
  const dl = v.downloads || [];
  const got = await Promise.all(dl.map((d) => (d.file ? read(path.join(dir, d.file)) : null)));
  const summary = ((await read(path.join(dir, 'summary.md'))) || '').toString();
  check('a batch run\'s steps: downloads are caught and listed with the run\'s files', dl.length === 2 && got[0] && got[0].equals(zip) && got[1] && got[1].toString() === 'this one took its time\n' && (v.files || []).some((f) => /downloads\/backup-2026\.zip$/.test(f.path.replace(/\\/g, '/'))) && /Downloaded: backup-2026\.zip \(/.test(summary), JSON.stringify(v.downloads || v.error || manifest.error));
  const up = JSON.parse(((await read(path.join(dir, 'steps.json'))) || '[]').toString());
  check('...a file is uploaded from a web address, and a path on the machine is refused', up[2] && up[2].ok && up[2].upload.received[0].name === 'dot.png' && up[3] && !up[3].ok && /not a path on the machine/.test(up[3].error), JSON.stringify(up.map((x) => x.error || x.upload)));
}

server.close();
if (failures) { console.log(`\n${failures} check(s) failed`); process.exit(1); }
console.log('\nall checks passed');
await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
process.exit(0);
