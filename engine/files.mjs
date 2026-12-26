// Files in and out (docs/files.md), shared by live sessions and batch runs.
//
//   out  whatever a page makes the browser download is caught, described (name, size, what it is, checksum) and
//        returned beside the step's other files, under downloads/
//   in   a file is put into a page: into a file field, into the file chooser a button opens, or dropped on an area
//
// Two rules hold everywhere:
//   - a file that goes into a page is a web address or a file the client sent with the command; never a path on the
//     machine that runs the browser (it is handed to the browser as bytes, so no path is involved at all)
//   - a file of that machine is never returned as a download
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

const MB = 1024 * 1024;
export const LIMITS = {
  download: 25 * MB,        // one downloaded file that is returned
  step: 40 * MB,            // all downloads returned with one step
  upload: 25 * MB,          // all files put into a page by one step
  uploadFiles: 10,
  drop: 8 * MB,             // dropped files are handed to the page by script
  startSeconds: 30,         // how long "download" waits for a file to start
  finishSeconds: 30,        // how long a step waits for a started download to finish
};

const oneLine = (e) => String((e && e.message) || e).split('\n')[0];
const size = (n) => (n >= MB ? `${(n / MB).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} bytes`);
export const sizeInWords = size;

// What a web server says a file is, by the end of its name. Used when a file is served to a page or put into one.
export const TYPES = { html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', json: 'application/json',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf',
  otf: 'font/otf', txt: 'text/plain; charset=utf-8', xml: 'application/xml', pdf: 'application/pdf', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wasm: 'application/wasm', webmanifest: 'application/manifest+json',
  csv: 'text/csv', md: 'text/markdown', zip: 'application/zip', gz: 'application/gzip', wav: 'audio/wav', mov: 'video/quicktime', heic: 'image/heic', bmp: 'image/bmp', tif: 'image/tiff', tiff: 'image/tiff',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ics: 'text/calendar', vcf: 'text/vcard', epub: 'application/epub+zip', rtf: 'application/rtf' };
export const typeFor = (name) => TYPES[path.extname(String(name)).slice(1).toLowerCase()] || 'application/octet-stream';

// A plain file name for a result folder, whatever the site called the file. Never a path, never hidden, never a
// name Windows reserves; a second file of the same name gets a number.
export function safeName(name, taken = new Set()) {
  let n = String(name || '').normalize('NFKC').replace(/[\u0000-\u001f\u007f<>:"|?*\\/]/g, '_').replace(/\s+/g, ' ').trim().replace(/^[. ]+/, '').replace(/[. ]+$/, '');
  if (!n) n = 'download';
  let ext = path.extname(n);
  if (ext.length > 12) ext = '';
  let stem = (ext ? n.slice(0, -ext.length) : n).slice(0, 100) || 'download';
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(stem)) stem = `_${stem}`;
  let out = stem + ext;
  for (let k = 2; taken.has(out.toLowerCase()); k++) out = `${stem} (${k})${ext}`;
  taken.add(out.toLowerCase());
  return out;
}

// What the bytes are, from how they begin (a name can say anything).
const MAGIC = [
  [[0x25, 0x50, 0x44, 0x46, 0x2d], 'PDF document'],
  [[0x50, 0x4b, 0x03, 0x04], 'ZIP archive'], [[0x50, 0x4b, 0x05, 0x06], 'ZIP archive (empty)'],
  [[0x1f, 0x8b], 'gzip archive'], [[0x42, 0x5a, 0x68], 'bzip2 archive'], [[0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00], 'xz archive'],
  [[0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c], '7-Zip archive'], [[0x52, 0x61, 0x72, 0x21], 'RAR archive'],
  [[0x89, 0x50, 0x4e, 0x47], 'PNG picture'], [[0xff, 0xd8, 0xff], 'JPEG picture'], [[0x47, 0x49, 0x46, 0x38], 'GIF picture'], [[0x42, 0x4d], 'BMP picture'],
  [[0x53, 0x51, 0x4c, 0x69, 0x74, 0x65, 0x20, 0x66, 0x6f, 0x72, 0x6d, 0x61, 0x74, 0x20, 0x33], 'SQLite database'],
  [[0x4d, 0x5a], 'Windows program'], [[0x7f, 0x45, 0x4c, 0x46], 'Linux program'],
  [[0xd0, 0xcf, 0x11, 0xe0], 'older Office document'], [[0x49, 0x44, 0x33], 'MP3 audio'], [[0x1a, 0x45, 0xdf, 0xa3], 'WebM or Matroska video'],
];
const ZIP_KINDS = { docx: 'Word document', xlsx: 'Excel workbook', pptx: 'PowerPoint presentation', epub: 'EPUB book', odt: 'OpenDocument text', ods: 'OpenDocument spreadsheet', jar: 'Java archive', apk: 'Android app' };
const TEXT_KINDS = { json: 'JSON data', csv: 'CSV table', tsv: 'TSV table', html: 'HTML page', htm: 'HTML page', xml: 'XML data', svg: 'SVG picture', md: 'Markdown text', ics: 'calendar file', vcf: 'contact card', sql: 'SQL text', log: 'log text', yaml: 'YAML data', yml: 'YAML data' };
export function kindOf(head, name = '') {
  const ext = path.extname(String(name)).slice(1).toLowerCase();
  if (!head || !head.length) return 'empty file';
  for (const [sig, kind] of MAGIC) {
    if (sig.every((b, i) => head[i] === b)) return kind === 'ZIP archive' && ZIP_KINDS[ext] ? `${ZIP_KINDS[ext]} (a ZIP archive inside)` : kind;
  }
  if (head.length >= 12 && head.subarray(0, 4).toString('latin1') === 'RIFF') return { WEBP: 'WebP picture', WAVE: 'WAV audio', 'AVI ': 'AVI video' }[head.subarray(8, 12).toString('latin1')] || 'RIFF file';
  if (head.length >= 12 && head.subarray(4, 8).toString('latin1') === 'ftyp') return /^(heic|heix|mif1|avif)/.test(head.subarray(8, 12).toString('latin1')) ? 'HEIC or AVIF picture' : 'MP4 or QuickTime video';
  if (head.length >= 262 && head.subarray(257, 262).toString('latin1') === 'ustar') return 'tar archive';
  // Text: no NUL bytes, and it reads as UTF-8 (a multi-byte character cut off at the end of the sample is fine).
  if (!head.includes(0)) {
    const s = head.toString('utf8');
    const bad = (s.slice(0, -4).match(/\ufffd/g) || []).length;
    if (bad <= s.length / 200) {
      if (TEXT_KINDS[ext]) return TEXT_KINDS[ext];
      const t = s.replace(/^\ufeff/, '').trimStart();
      if (/^<(!doctype html|html)/i.test(t)) return 'HTML page';
      if (/^<\?xml|^<svg/i.test(t)) return /<svg/i.test(t.slice(0, 600)) ? 'SVG picture' : 'XML data';
      if (/^[{[]/.test(t)) return 'JSON data (by its first character)';
      return 'text';
    }
  }
  return 'binary data';
}

const sha256 = (file) => new Promise((ok, fail) => {
  const h = crypto.createHash('sha256');
  createReadStream(file).on('data', (d) => h.update(d)).on('error', fail).on('end', () => ok(h.digest('hex')));
});
// Where a download came from, short enough to print: a made-up address (blob:, data:) says only that.
function cameFrom(url) {
  const u = String(url || '');
  if (/^blob:/i.test(u)) return 'made by the page itself (a blob)';
  if (/^data:/i.test(u)) return 'made by the page itself (a data address)';
  return u.length > 300 ? `${u.slice(0, 300)}...` : u;
}

// Catches every download of a browser context, in every window it has or opens.
export class Downloads {
  constructor() { this.items = []; this.count = 0; this.watched = new WeakSet(); this.blank = new WeakMap(); }

  watch(context) {
    const onPage = (p, opened) => {
      if (this.watched.has(p)) return;
      this.watched.add(p);
      p.on('download', (d) => this.started(d, p));
      if (!opened) return;
      // A window that has shown nothing yet, and since when; forgotten as soon as it shows a page.
      const real = () => !/^(|about:blank)$/.test(p.url());
      if (real()) return;
      this.blank.set(p, Date.now());
      p.on('framenavigated', (f) => { if (f === p.mainFrame() && real()) this.blank.delete(p); });
    };
    for (const p of context.pages()) onPage(p, false);
    context.on('page', (p) => onPage(p, true));
  }

  started(d, page) {
    const item = { n: ++this.count, name: d.suggestedFilename(), from: d.url(), done: false, file: null, failure: null, waited: false };
    item.finished = d.failure()
      .then(async (f) => { if (f) item.failure = f; else item.file = await d.path(); })
      .catch((e) => { item.failure = oneLine(e); })
      .then(() => { item.done = true; });
    item.drop = () => d.delete().catch(() => {});
    // A link that opens a new window only to download leaves a window behind that never showed anything: close
    // it, as the browser does for a person. (The download is reported on that window in some browsers and on the
    // one that opened it in others.)
    const at = Date.now(), ctx = page.context();
    const sweep = async () => {
      try { for (const p of ctx.pages()) if (this.blank.has(p) && Math.abs(at - this.blank.get(p)) < 15000 && await p.opener()) { this.blank.delete(p); await p.close(); } } catch {}
    };
    // In a real window the new tab can arrive after a small file has already finished: look again for a moment.
    item.finished.then(async () => { await sweep(); for (const ms of [400, 1200, 3000]) setTimeout(sweep, ms).unref?.(); });
    this.items.push(item);
  }

  // A file on its way to somewhere else than this machine (a phone keeps its own): `arrives` gives the copy here.
  begun({ name, from, arrives }) {
    const item = { n: ++this.count, name, from, done: false, file: null, failure: null, waited: false };
    item.finished = arrives.then((f) => { item.file = f; }).catch((e) => { item.failure = oneLine(e); }).then(() => { item.done = true; });
    item.drop = () => (item.file ? fs.rm(item.file, { force: true }).catch(() => {}) : undefined);
    this.items.push(item);
  }

  // A file the engine fetched itself ("save"): it goes the same way as one the browser downloaded.
  add({ name, from, file, how }) {
    this.items.push({ n: ++this.count, name, from, file, how, done: true, failure: null, waited: true, finished: Promise.resolve(), drop: () => fs.rm(file, { force: true }).catch(() => {}) });
  }

  get waiting() { return this.items.length; }

  // Forget everything caught so far (the window was somewhere nothing may be returned from).
  discard() {
    for (const i of this.items) i.finished.then(() => i.drop());
    this.items = [];
  }

  // Waits (once per download) for started downloads to finish, then moves the finished ones into <dir>/downloads/.
  // Returns what to say about each, or null when there was none: a step without a download waits for nothing.
  //   refuse(entry)  -> a reason not to return this file at all, or null
  //   holds(buffer)  -> true when the bytes must not leave (they hold a secret in readable form)
  async collect(dir, { waitMs = LIMITS.finishSeconds * 1000, refuse = null, holds = null, tell = (s) => s } = {}) {
    if (!this.items.length) return null;
    const fresh = this.items.filter((i) => !i.done && !i.waited);
    if (fresh.length) {
      let timer;
      await Promise.race([Promise.all(fresh.map((i) => i.finished)), new Promise((ok) => { timer = setTimeout(ok, Math.max(0, waitMs)); })]);
      clearTimeout(timer);
      for (const i of fresh) i.waited = true;
    }
    const out = [], files = [], taken = new Set();
    let total = 0;
    for (const item of [...this.items]) {
      const entry = { name: tell(String(item.name || '').slice(0, 200)), from: tell(cameFrom(item.from)) };
      if (item.how) entry.how = item.how;
      out.push(entry);
      if (!item.done) { entry.state = 'still downloading'; entry.note = 'it is returned with the step during which it finishes (for example: wait 5000)'; continue; }
      this.items.splice(this.items.indexOf(item), 1);
      try {
        if (item.failure) { entry.failed = tell(String(item.failure).slice(0, 200)); continue; }
        const st = await fs.stat(item.file);
        entry.bytes = st.size;
        const fh = await fs.open(item.file, 'r');
        const head = Buffer.alloc(Math.min(st.size, 4096));
        try { await fh.read(head, 0, head.length, 0); } finally { await fh.close(); }
        entry.type = kindOf(head, item.name);
        entry.sha256 = await sha256(item.file);
        let why = /^file:/i.test(String(item.from)) ? 'it is a file of the machine that runs the browser, not something the page sent' : refuse ? refuse(entry) : null;
        if (!why && st.size > LIMITS.download) why = `it is ${size(st.size)}; a file is returned up to ${size(LIMITS.download)}`;
        if (!why && total + st.size > LIMITS.step) why = `this step's downloads together are over ${size(LIMITS.step)}`;
        if (!why && holds && holds(await fs.readFile(item.file))) why = 'it holds a secret or sign-in data in readable form';
        if (why) { entry.notReturned = why; continue; }
        const name = safeName(item.name, taken);
        await fs.mkdir(path.join(dir, 'downloads'), { recursive: true });
        await fs.copyFile(item.file, path.join(dir, 'downloads', name));
        entry.file = `downloads/${name}`;
        files.push(entry.file);
        total += st.size;
      } catch (e) { entry.failed = tell(oneLine(e).slice(0, 200)); }
      finally { await item.drop(); }
    }
    return { list: out, files };
  }
}

// ---------------------------------------------------------------------------- files into a page
// A file sent with the session (files/<name>) or with one command (up/<step>/<name>).
const SENT = /^(?:files|up\/\d{1,6})\/(?![. ]+$)[A-Za-z0-9 ._()-]{1,120}$/;
const NOT_A_PATH = 'A file for a page is a web address (http:// or https://) or a file sent with the command, not a path on the machine that runs the browser';

// -> [{ name, mimeType, buffer }]: what the browser is handed. `readSent(name)` reads a file the client sent.
export async function readUploads(specs, readSent) {
  const list = (Array.isArray(specs) ? specs : [specs]).filter((s) => s !== undefined && s !== null && s !== '');
  if (!list.length) throw new Error('upload needs a file: upload <target> <file> (a file on your side, or a web address).');
  if (list.length > LIMITS.uploadFiles) throw new Error(`At most ${LIMITS.uploadFiles} files in one upload.`);
  const out = [];
  let total = 0;
  for (const raw of list) {
    const spec = String(raw);
    let name, buffer;
    if (/^https?:\/\//i.test(spec)) {
      const r = await fetch(spec, { redirect: 'follow' });
      if (!r.ok) throw new Error(`Could not fetch the file to upload: HTTP ${r.status}`);
      if (Number(r.headers.get('content-length')) > LIMITS.upload) throw new Error(`The file to upload is larger than ${size(LIMITS.upload)}.`);
      buffer = Buffer.from(await r.arrayBuffer());
      const last = new URL(r.url).pathname.split('/').pop() || '';
      try { name = decodeURIComponent(last); } catch { name = last; }
      name = safeName(name || 'file');
    } else if (SENT.test(spec) && readSent) {
      try { buffer = Buffer.from(await readSent(spec)); } catch { throw new Error(`"${spec.split('/').pop()}" was not sent with this command.`); }
      name = spec.split('/').pop();
    } else throw new Error(`${NOT_A_PATH}: ${spec.slice(0, 80)}`);
    total += buffer.length;
    if (total > LIMITS.upload) throw new Error(`The files to upload are larger than ${size(LIMITS.upload)} together.`);
    out.push({ name, mimeType: typeFor(name).split(';')[0], buffer });
  }
  return out;
}

// What a file field is, in words, and what it asks for. Runs in the page.
const fieldFacts = (el) => {
  const label = (el.labels && el.labels[0] && el.labels[0].innerText) || el.getAttribute('aria-label') || el.title || '';
  return {
    field: `input${el.id ? '#' + el.id : el.name ? `[name="${el.name}"]` : '[type=file]'}`, label: String(label).trim().replace(/\s+/g, ' ').slice(0, 60),
    accept: el.accept || '', multiple: !!el.multiple, folder: !!el.webkitdirectory, disabled: !!el.disabled,
  };
};
const received = (el) => [...(el.files || [])].map((f) => ({ name: f.name, bytes: f.size, type: f.type }));
// Does the file match what the field asks for? A person's file chooser would hide it otherwise (until they switch
// the chooser to "All files"), so it is worth saying; the page gets the file either way.
function matchesAccept(accept, file) {
  const wants = String(accept || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (!wants.length) return true;
  const ext = path.extname(file.name).toLowerCase(), type = file.mimeType.toLowerCase();
  return wants.some((w) => (w.startsWith('.') ? w === ext : w.endsWith('/*') ? type.startsWith(w.slice(0, -1)) : w === type));
}

// Puts files into the page. One of:
//   chooser  the file chooser the page has open (it asked for a file in an earlier step)
//   loc      a file field, its label, something that holds one file field, or (drop) an area files are dropped on;
//            anything else is clicked, and the file chooser that opens is answered
//   neither  the page's only file field
// `asked()` returns the chooser the page opened since `forget()` (the caller keeps the listener).
export async function putFiles({ page, loc, chooser, files, drop = false, asked, forget, clickMs = 5000 }) {
  const done = { files: files.map((f) => ({ name: f.name, bytes: f.buffer.length })) };
  const finish = async (el, how) => {
    done.how = how;
    if (el) {
      const facts = await el.evaluate(fieldFacts).catch(() => null);
      if (facts) {
        done.into = facts.field + (facts.label ? ` ("${facts.label}")` : '');
        done.received = await el.evaluate(received).catch(() => []);
        const odd = files.filter((f) => !matchesAccept(facts.accept, f)).map((f) => f.name);
        if (odd.length) done.note = `the field asks for "${facts.accept}"; ${odd.join(', ')} ${odd.length > 1 ? 'do' : 'does'} not match, so a person's file chooser would not offer ${odd.length > 1 ? 'them' : 'it'} unless they switch it to "All files". The page received ${odd.length > 1 ? 'them' : 'it'} all the same.`;
      }
    }
    return done;
  };
  const intoField = async (el, how) => {
    const facts = await el.evaluate(fieldFacts);
    if (facts.disabled) throw new Error(`The file field ${facts.field} is switched off (disabled).`);
    if (facts.folder) throw new Error(`The file field ${facts.field} asks for a whole folder, which can't be sent this way.`);
    if (files.length > 1 && !facts.multiple) throw new Error(`The file field ${facts.field} takes one file, and ${files.length} were given.`);
    await el.setInputFiles(files, { timeout: 15000 });
    return finish(el, how);
  };

  if (!loc && chooser) {
    if (files.length > 1 && !chooser.isMultiple()) throw new Error(`The file chooser the page opened takes one file, and ${files.length} were given.`);
    await chooser.setFiles(files, { timeout: 15000 });
    return finish(chooser.element(), 'the file chooser the page had opened');
  }
  if (!loc) {
    const all = page.locator('input[type=file]');
    const n = await all.count();
    if (n === 1) return intoField(all.first(), 'the page\'s only file field');
    if (!n) throw new Error('This page has no file field. Name the button or area that takes the file: upload <target> <file>.');
    const facts = [];
    for (let i = 0; i < Math.min(n, 8); i++) facts.push(await all.nth(i).evaluate(fieldFacts).then((f) => f.field + (f.label ? ` ("${f.label}")` : '')).catch(() => '?'));
    throw new Error(`This page has ${n} file fields; say which: ${facts.join(', ')}. For example: upload selector=${facts[0].split(' ')[0]} <file>.`);
  }

  const kind = await loc.evaluate((el) => {
    const isField = (x) => x instanceof HTMLInputElement && x.type === 'file';
    if (isField(el)) return 'field';
    if (el instanceof HTMLLabelElement && isField(el.control)) return 'label';
    return el.querySelectorAll('input[type=file]').length === 1 ? 'holds' : 'other';
  }, null, { timeout: 8000 });
  if (drop) {
    const bytes = files.reduce((s, f) => s + f.buffer.length, 0);
    if (bytes > LIMITS.drop) throw new Error(`Dropped files are handed to the page by script, up to ${size(LIMITS.drop)} together.`);
    const data = await page.evaluateHandle((items) => {
      const dt = new DataTransfer();
      for (const f of items) dt.items.add(new File([Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0))], f.name, { type: f.type }));
      return dt;
    }, files.map((f) => ({ name: f.name, type: f.mimeType, b64: f.buffer.toString('base64') })));
    for (const type of ['dragenter', 'dragover', 'drop']) await loc.dispatchEvent(type, { dataTransfer: data }, { timeout: 8000 });
    await data.dispose().catch(() => {});
    done.approximation = 'the files were dropped by script (dragenter, dragover, drop with the files attached): a drag from the desktop itself can\'t be made from here, so what the page shows while a file hovers over it was not exercised';
    return finish(null, 'dropped on the target');
  }
  if (kind === 'field') return intoField(loc, 'the file field');
  if (kind === 'label') return intoField((await loc.evaluateHandle((el) => el.control)).asElement(), 'the file field behind this label');
  if (kind === 'holds') return intoField(loc.locator('input[type=file]'), 'the file field inside the target');
  forget();
  await loc.click({ timeout: 8000 });
  let fc = null;
  for (const until = Date.now() + clickMs; !fc && Date.now() < until;) { fc = await asked(); if (!fc) await new Promise((ok) => setTimeout(ok, 100)); }
  if (!fc) throw new Error('Clicking this did not open a file chooser. Name the file field itself or the button that opens the chooser; for an area that only takes dropped files add drop=1.');
  forget();
  if (files.length > 1 && !fc.isMultiple()) throw new Error(`The file chooser takes one file, and ${files.length} were given.`);
  await fc.setFiles(files, { timeout: 15000 });
  return finish(fc.element(), 'the file chooser that the target opened');
}

// "download <address>" and "save": the file is fetched with the browser's cookies, without opening it in the window.
export async function fetchFile({ context, downloads, url, seconds = LIMITS.startSeconds, how = 'fetched with the browser\'s cookies, without opening it in the window (a second request when the window already shows it)' }) {
  const r = await context.request.get(url, { timeout: seconds * 1000, maxRedirects: 10, failOnStatusCode: false });
  try {
    if (!r.ok()) throw new Error(`The file could not be fetched: HTTP ${r.status()}.`);
    const h = r.headers();
    if (Number(h['content-length']) > 8 * LIMITS.download) throw new Error(`The file is ${sizeInWords(Number(h['content-length']))}: too large to fetch this way.`);
    const cd = h['content-disposition'] || '';
    let name = (cd.match(/filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/) || [])[1];
    try { name = name ? decodeURIComponent(name.trim()) : null; } catch { name = null; }
    name ||= (cd.match(/filename\s*=\s*"([^"]*)"/) || cd.match(/filename\s*=\s*([^;]+)/) || [])[1];
    if (!name) { const last = new URL(r.url()).pathname.split('/').pop() || ''; try { name = decodeURIComponent(last); } catch { name = last; } }
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-file-'));
    const file = path.join(tmp, safeName(name || 'download'));
    await fs.writeFile(file, await r.body());
    downloads.add({ name: path.basename(file), from: r.url(), file, how });
  } finally { await r.dispose().catch(() => {}); }
}

// After a click that should download: waits for a download to start. Some browsers show a file in the window where
// others download it (a PDF in Edge and Chrome; a text or data file in WebKit, even when the site says
// "attachment"). Then no download ever starts, and the file the window came to show is fetched instead.
export async function awaitDownload({ page, context, downloads, had, seconds, from = page.url() }) {
  let shownSince = 0;
  for (const until = Date.now() + seconds * 1000; downloads.count === had && Date.now() < until;) {
    await new Promise((r) => setTimeout(r, 150));
    const now = page.url();
    const type = now !== from && /^https?:/i.test(now) ? await page.evaluate(() => (document.readyState === 'loading' ? '' : document.contentType)).catch(() => '') : '';
    if (!type || /^(text\/html|application\/xhtml\+xml)$/i.test(type)) { shownSince = 0; continue; }
    shownSince ||= Date.now();
    if (Date.now() - shownSince < 1200) continue;   // a download that is only just starting still counts as one
    if (downloads.count !== had) return;
    await fetchFile({ context, downloads, url: now, seconds, how: `this browser showed the file in the window instead of downloading it (${type}), and the window is still on it; the file was fetched with the browser's cookies, in a second request` });
    return;
  }
  if (downloads.count === had) throw new Error(`Nothing started downloading within ${seconds} s of clicking this. If the browser shows the file in the window instead (Edge shows PDFs in its own viewer), "save" returns it.`);
}
