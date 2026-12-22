#!/usr/bin/env node
// Self-test for before/after comparison (compare.mjs, compare-run.mjs), against two versions of a local page
// whose differences are known in advance (test-pages/compare/before and /after):
//   added      a banner above everything (which pushes the rest of the page down 48 px)
//   changed    one sentence's text; a button's background; one paragraph's text colour
//   picture    an image with the same address and size but another drawing in it
//   removed    one paragraph
//   noise      a paragraph drawn a fraction of a pixel off (must NOT count)
//   unsteady   a number the page makes up on every load (must be listed apart, not counted)
// No network. Runs with a Linux browser and through the Windows path (real Edge on a Windows machine).
//
//   node selftest-compare.mjs            (BROWSER=webkit|firefox for the Linux part in another browser)
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import { areaDiffers, pairUp, compareVersions } from './compare.mjs';
import { runCompareJob, fetchSent, serveSent, homes } from './compare-run.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const run = promisify(execFile);
const sent = path.join(here, 'test-pages', 'compare');
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-compare-test-'));
let failures = 0;
const check = (name, cond, detail = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail ? `  (${String(detail).slice(0, 500)})` : ''}`); if (!cond) failures++; };
const exists = (p) => fs.stat(p).then((s) => s.size, () => 0);

// ---------------------------------------------------------------------------- what counts as a difference
{
  const W = 64, H = 48;
  const picture = (draw) => { const d = Buffer.alloc(W * H * 4, 255); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const v = draw(x, y); const i = (y * W + x) * 4; d[i] = v[0]; d[i + 1] = v[1]; d[i + 2] = v[2]; } return { width: W, height: H, data: d }; };
  const white = [255, 255, 255], black = [0, 0, 0];
  // "Text": upright strokes two pixels wide. `off` moves them by a fraction of a pixel, as smoothing draws it.
  const strokes = (off, ink = black) => picture((x, y) => {
    if (y < 8 || y > 40) return white;
    const cover = Math.max(0, Math.min(x + 1, (x - (x % 8)) + 2 + off + 2) - Math.max(x, (x - (x % 8)) + 2 + off));
    return ink.map((c) => Math.round(255 - (255 - c) * cover));
  });
  const same = (a, b, o) => areaDiffers(a, b, 0, 0, 0, 0, W, H, [], o) === null;
  check('the same picture twice is no difference', same(strokes(0), strokes(0)));
  check('strokes drawn 0.4 px off are no difference (smoothing)', same(strokes(0), strokes(0.4)));
  check('...but they are one when smoothing is not set aside', !same(strokes(0), strokes(0.4), { strict: true }));
  check('strokes moved by 3 px are a difference', !same(strokes(0), strokes(3)));
  // Text, whose look its description states: each word may sit a pixel or two off (whole-pixel placing, ClearType).
  check('text set 1.5 px to the side is a difference for a picture, and none for text', !same(strokes(0), strokes(1.5)) && same(strokes(0), strokes(1.5), { nudge: true }));
  check('...text 4 px to the side is still one', !same(strokes(0), strokes(4), { nudge: true }));
  check('...and so are strokes twice as thick, or lighter by half', !same(strokes(0), picture((x, y) => (y >= 8 && y <= 40 && x % 8 >= 2 && x % 8 < 6 ? black : white)), { nudge: true }) && !same(strokes(0), strokes(0, [140, 140, 140]), { nudge: true }));
  const fringe = (off) => { const p = strokes(off); for (let i = 0; i < p.data.length; i += 4) if (p.data[i] > 40 && p.data[i] < 215) { p.data[i] = Math.min(255, p.data[i] + 50); p.data[i + 2] = Math.max(0, p.data[i + 2] - 50); } return p; };
  check('coloured edges (sub-pixel smoothing) against grey ones, half a pixel off, are no difference for text', same(fringe(0), strokes(0.5), { nudge: true }) && same(fringe(0.3), fringe(1.2), { nudge: true }));
  check('the same strokes in another colour are a difference', !same(strokes(0, [68, 68, 68]), strokes(0, [0, 102, 0])));
  check('new strokes on an empty area are a difference', !same(picture(() => white), strokes(0)));
  check('a flat area 5 of 255 levels lighter is no difference', same(picture(() => [200, 200, 200]), picture(() => [205, 205, 205])));
  check('...30 levels lighter is one', !same(picture(() => [200, 200, 200]), picture(() => [230, 230, 230])));
  const dot = picture((x, y) => (x >= 20 && x < 24 && y >= 20 && y < 24 ? black : white));
  const d = areaDiffers(picture(() => white), dot, 0, 0, 0, 0, W, H);
  check('a 4x4 px dot is found, and where', d && d.box[0] <= 20 && d.box[1] <= 20 && d.box[0] + d.box[2] >= 24 && d.box[1] + d.box[3] >= 24 && d.box[2] <= 16, JSON.stringify(d));
  check('...unless it lies in a part left out (a child element compared by itself)', areaDiffers(picture(() => white), dot, 0, 0, 0, 0, W, H, [[16, 16, 12, 12]]) === null);

  const el = (tag, text, extra = {}) => ({ tag, kind: text ? 'text' : 'box', text: text || '', p: -1, r: [0, 0, 10, 10], s: {}, ...extra });
  const A = [el('h1', 'Title'), el('p', 'One two three four'), el('p', 'Gone soon'), el('a', 'Buy'), el('p', 'End')];
  const B = [el('p', 'Brand new'), el('h1', 'Title'), el('p', 'One two three five'), el('a', 'Order'), el('p', 'End')];
  const m = pairUp(A, B);
  const pair = (i) => (m.pairs.find((p) => p[0] === i) || [])[1];
  check('pairing: same text pairs, a reworded sentence pairs, a renamed button pairs', pair(0) === 1 && pair(1) === 2 && pair(3) === 3 && pair(4) === 4, JSON.stringify(m));
  check('pairing: what has no counterpart is added or removed', JSON.stringify(m.added) === '[0]' && JSON.stringify(m.removed) === '[2]', JSON.stringify(m));
  // Three pieces replaced by three others: paired by resemblance, not by position.
  const C = [el('h1', 'Title'), el('span', '['), el('span', 'nbytes=None'), el('span', ']'), el('p', 'End')];
  const D = [el('h1', 'Title'), el('span', 'nbytes'), el('span', '='), el('span', 'None'), el('p', 'End')];
  const m2 = pairUp(C, D);
  check('pairing: of several unlike pieces only the ones that resemble each other pair', m2.pairs.some((p) => p[0] === 2 && (p[1] === 1 || p[1] === 3)) && m2.removed.length === 2 && m2.added.length === 2, JSON.stringify(m2));

  // A whole comparison from descriptions and pictures made here: what is a consequence, and what is the same address.
  const png = (h) => PNG.sync.write(Object.assign(new PNG({ width: 400, height: h }), { data: Buffer.alloc(400 * h * 4, 255) }));
  const snap = (els, h = 200) => ({ title: 'T', url: 'x', pixelRatio: 1, page: [400, h], elements: els, more: null });
  const box = (tag, text, r, p, extra = {}) => ({ tag, kind: text ? 'text' : 'box', text: text || '', p, r, s: { bg: 'none', bgImage: 'none', border: 'none', radius: '0px', shadow: 'none', opacity: '1', padding: '0px', ...(text ? { colour: '#000000', font: 'Arial', size: '16px', weight: '400', slant: 'normal', line: 'none', align: 'start', lineHeight: 'normal', spacing: 'normal', case: 'none' } : {}) }, ...extra });
  const page = (word, colour, base, wide) => [box('html', '', [0, 0, 400, 200], -1), box('body', '', [0, 0, 400, 200], 0), box('ul', '', [10, 10, wide + 40, 20], 1, { s: { ...box('ul', '').s, border: '1px solid #000000' } }),
    box('li', '»', [10, 10, wide + 20, 20], 2), box('a', word, [30, 10, wide, 20], 3, { a: { link: `${base}docs/page.html` } }),
    box('p', 'Use the module with care.', [10, 60, 300, 20], 1), box('code', 'module', [50, 60, 50, 20], 5, { s: { ...box('code', 'x').s, colour } }),
    box('p', 'The module is small.', [10, 90, 300, 20], 1), box('code', 'module', [50, 90, 50, 20], 7, { s: { ...box('code', 'x').s, colour } }),
    { ...box('img', '', [10, 120, 40, 40], 1), kind: 'media', a: { picture: `${base}_static/logo.svg` }, label: 'Logo' }];
  const old = 'https://example.org/1.0/docs/page.html', neu = 'https://example.org/2.0/docs/page.html';
  check('where two versions live is worked out from their addresses', JSON.stringify(homes(old, neu)) === '["https://example.org/1.0/","https://example.org/2.0/"]' && JSON.stringify(homes('https://example.org/a', 'https://staging.example.org/a')) === '["https://example.org/","https://staging.example.org/"]' && homes(old, old) === null);
  const res = compareVersions({ snap: snap(page('The Standard Library', '#0072aa', 'https://example.org/1.0/', 160)), png: png(200) }, { snap: snap(page('The standard library', '#000000', 'https://example.org/2.0/', 150)), png: png(200) }, { bases: homes(old, neu) });
  const lines = res.changes.map((c) => c.line);
  check('a reworded link is one change; the boxes around it that shrank with it are not', lines.filter((l) => /Standard Library” → “The standard library/.test(l)).length === 1 && !lines.some((l) => /size \d/.test(l)), lines.join(' | '));
  check('addresses that differ only by where the version lives are not changes', !lines.some((l) => /link target|picture address/.test(l)) && /counted as the same/.test(res.sameHome || ''), lines.join(' | '));
  const md = (await import('./compare.mjs')).report(res, { title: 't', before: old, after: neu });
  check('the same change in two places is said once, with both marks', res.counts.changed === 3 && /In 2 places \(marks \d+, \d+\): Changed: the text “module” \(code\): text colour #0072aa → #000000/.test(md), md);
  const far = compareVersions({ snap: snap(page('A', '#000000', 'https://example.org/1.0/', 100)), png: png(200) }, { snap: snap(page('A', '#000000', 'https://elsewhere.example/', 100)), png: png(200) }, { bases: homes(old, neu) });
  // A picture is drawn in the line like a word (display: inline), but its new size is its own.
  const shrunk = (side) => page('A', '#000000', 'https://example.org/1.0/', 100).map((e) => ({ ...e, inline: 1, ...(e.tag === 'img' ? { r: [10, 120, side, side] } : {}) }));
  const img = compareVersions({ snap: snap(shrunk(40)), png: png(200) }, { snap: snap(shrunk(20)), png: png(200) });
  check('a picture that got smaller is a change, a link whose outline changed with its line is not', img.changes.length === 1 && /the image “Logo” \(img\): size 40×40 → 20×20 px/.test(img.changes[0].line), img.changes.map((c) => c.line).join(' | '));
  check('...an address that points somewhere else is one', far.changes.filter((c) => /link target|picture address/.test(c.line)).length === 2, far.changes.map((c) => c.line).join(' | '));
}

// ---------------------------------------------------------------------------- the two test versions, end to end
const BROWSER = process.env.BROWSER || 'chromium';   // the Linux part runs in the browser under test
const modes = process.platform === 'win32' ? [['windows', { os: 'windows' }]] : [[`linux, ${BROWSER}`, { browsers: [BROWSER] }], ...(BROWSER === 'chromium' ? [['windows (stand-in off Windows)', { os: 'windows' }]] : [])];
const versions = { before: { sent: 'before', name: 'version 1' }, after: { sent: 'after', name: 'version 2' } };
for (const [mode, extra] of modes) {
  console.log(`\n-- ${mode}`);
  const out = path.join(tmp, mode.split(/[ ,]/)[0]);
  const code = await runCompareJob({ compare: versions, devices: ['desktop'], ...extra }, { outDir: out, label: 'selftest', sentDir: sent });
  const manifest = JSON.parse(await fs.readFile(path.join(out, 'manifest.json'), 'utf8').catch(() => '{}'));
  const v = (manifest.variants || [])[0] || {};
  check('the comparison runs', code === 0 && manifest.status === 'ok' && v.status === 'ok', JSON.stringify([code, manifest.status, manifest.error, v.error]));
  if (v.status !== 'ok') continue;
  const dir = path.join(out, v.dir);
  const r = JSON.parse(await fs.readFile(path.join(dir, 'changes.json'), 'utf8'));
  const md = await fs.readFile(path.join(dir, 'changes.md'), 'utf8');
  console.log(md.split('\n').filter((l) => /^(\*\*|\d+\.|- )/.test(l)).map((l) => `      ${l.slice(0, 230)}`).join('\n'));
  const of = (kind, re) => r.changes.filter((c) => c.kind === kind && re.test(c.line));
  check('both versions are stamped with the same, complete conditions', ['os', 'browser', 'window', 'scale', 'scrollbar', 'contrast', 'channel'].every((k) => r.conditions[k]) && /Conditions, the same for both/.test(md) && !r.limits.some((l) => /NOT taken under the same/.test(l)), r.conditions.line);
  check('added: the banner, once', of('added', /free delivery/).length === 1 && r.counts.added === 1, JSON.stringify(r.counts));
  check('removed: the paragraph, once', of('removed', /Free returns/).length === 1 && r.counts.removed === 1);
  check('changed text: both wordings are given', of('changed', /text “Everything is 20% off this week.” → “Everything is 25% off this week.”/).length === 1);
  check('changed look: the button\'s background, old and new colour', of('changed', /Shop now.*background #0055aa → #d00000/).length === 1);
  check('changed look: the paragraph\'s text colour', of('changed', /Bright yellow.*text colour #444444 → #006600/).length === 1);
  check('exactly those three are "changed"', r.counts.changed === 3, JSON.stringify(r.changes.filter((c) => c.kind === 'changed').map((c) => c.line)));
  check('a picture with the same address and size but another drawing is found', of('looks', /spring flowers.*picture itself is different/).length === 1 && r.counts.looks === 1, JSON.stringify(r.changes.filter((c) => c.kind === 'looks').map((c) => c.line)));
  check('a paragraph drawn a fraction of a pixel off is NOT a change', !r.changes.some((c) => /before noon/.test(c.line)));
  check('what the banner pushed down is one line, not a change each, and comes after the changes', of('moved', /elements 48 px down, from the heading “Spring sale”/).length === 1 && !r.changes.some((c) => c.kind !== 'moved' && /\bmoved \d/.test(c.line)) && r.changes.findIndex((c) => c.kind === 'moved') === 6 && /\n\nOnly moved, nothing else about them changed/.test(md));
  check('the grown page and page body are not listed as changes', !r.changes.some((c) => /the page( body)?:/.test(c.line)));
  check('a number the page makes up on each load is listed apart, not counted', r.notCounted.length === 1 && /span#count/.test(r.notCounted[0]) && !r.changes.some((c) => /span#count/.test(c.line)), JSON.stringify(r.notCounted));
  check('the headline counts 6 changes', /^\*\*6 changes\*\* \(1 added \+, 1 removed −, 3 changed ~, 1 looking different ~\); 2 more lines for what only moved >$/m.test(md), md.split('\n').find((l) => l.startsWith('**')));
  const sizes = await Promise.all(['before.jpg', 'after.jpg', 'before-marked.jpg', 'after-marked.jpg', ...r.changes.map((c) => `changes/${String(c.n).padStart(2, '0')}.jpg`)].map((f) => exists(path.join(dir, f))));
  check(`the pictures are there: both versions, both marked, ${r.changes.length} close-ups`, sizes.every((s) => s > 1500), sizes.join(','));
  // The marks themselves: the frame of the added banner on the after picture is drawn in the colour of "+".
  const banner = r.changes.find((c) => c.kind === 'added'), scale = r.conditions.pixelRatio?.value || 1;
  const marked = jpeg.decode(await fs.readFile(path.join(dir, 'after-marked.jpg')), { useTArray: true }), plain = jpeg.decode(await fs.readFile(path.join(dir, 'after.jpg')), { useTArray: true });
  const at = (img, x, y) => { const i = (Math.round(y) * img.width + Math.round(x)) * 4; return [img.data[i], img.data[i + 1], img.data[i + 2]]; };
  const px = [(banner.after[0] + banner.after[2] / 2) * scale, (banner.after[1] + banner.after[3]) * scale + 1];
  const [mr, mg, mb] = at(marked, ...px), [pr, pg] = at(plain, ...px);
  check('the banner is framed on the marked after picture, and not on the plain one', mg > mr + 50 && mg > mb + 40 && Math.abs(pr - pg) < 30, JSON.stringify([at(marked, ...px), at(plain, ...px)]));
}

// A version against itself, and what loading it twice is for.
if (process.platform !== 'win32') {
  console.log('\n-- a version against itself');
  const twice = path.join(tmp, 'twice'), once = path.join(tmp, 'once');
  const self = { before: versions.before, after: { sent: 'after', name: 'version 1 again' } };
  const copy = path.join(tmp, 'self');
  await fs.cp(path.join(sent, 'before'), path.join(copy, 'before'), { recursive: true });
  await fs.cp(path.join(sent, 'before'), path.join(copy, 'after'), { recursive: true });
  await runCompareJob({ compare: self, devices: ['desktop', 'mobile'], browsers: [BROWSER] }, { outDir: twice, label: 'selftest', sentDir: copy });
  let m = JSON.parse(await fs.readFile(path.join(twice, 'manifest.json'), 'utf8'));
  check('the same version twice: no differences, on a desktop and on a phone', m.status === 'ok' && m.variants.length === 2 && m.variants.every((x) => x.same === true && x.changes === 0 && x.notCounted === 1) && m.compare.changes === 0, JSON.stringify(m.variants.map((x) => [x.device, x.same, x.changes, x.error])));
  check('...and no marked pictures are made for nothing', !(await exists(path.join(twice, m.variants[0].dir, 'after-marked.jpg'))) && /No differences found/.test(await fs.readFile(path.join(twice, 'summary.md'), 'utf8')));
  await runCompareJob({ compare: self, devices: ['desktop'], browsers: [BROWSER], twice: false }, { outDir: once, label: 'selftest', sentDir: copy });
  m = JSON.parse(await fs.readFile(path.join(once, 'manifest.json'), 'utf8'));
  const r = JSON.parse(await fs.readFile(path.join(once, m.variants[0].dir, 'changes.json'), 'utf8'));
  check('with "twice": false the made-up number counts as a change, and the result says why', m.variants[0].changes === 1 && /span#count/.test(r.changes[0].line) && r.limits.some((l) => /loaded once only/.test(l)), JSON.stringify(r.changes.map((c) => c.line)));

  // ---------------------------------------------------------------------------- what a job may name
  const rejected = async (job) => { const out = path.join(tmp, `bad-${Math.random().toString(36).slice(2)}`); const code = await runCompareJob({ browsers: [BROWSER], ...job }, { outDir: out, label: 'selftest', sentDir: sent }); const mm = JSON.parse(await fs.readFile(path.join(out, 'manifest.json'), 'utf8')); return code === 1 && mm.status === 'invalid-job' ? mm.error : `not rejected: ${mm.status}`; };
  const silent = console.error; console.error = () => {};
  const bad = [];
  for (const [what, job, re] of [
    ['a path on the machine', { compare: { before: '/etc/passwd', after: versions.after } }, /not a path on the machine/],
    ['a file: address', { compare: { before: 'file:///etc/passwd', after: versions.after } }, /not a path on the machine/],
    ['the after files as the before version', { compare: { before: { sent: 'after' }, after: versions.after } }, /must be "before"/],
    ['a full address as a page', { compare: versions, pages: ['file:///etc/passwd'] }, /not a full address/],
    ['another site as a page', { compare: versions, pages: ['//example.org/x'] }, /not a full address/],
    ['no after version', { compare: { before: versions.before } }, /needs "before" and "after"/],
    ['too many combinations', { compare: versions, devices: ['desktop', 'laptop', 'tablet', 'mobile'], pages: ['index.html', 'a', 'b', 'c'] }, /At most 12/],
  ]) { const said = await rejected(job); if (!re.test(said)) bad.push(`${what}: ${said}`); }
  console.error = silent;
  check('a job is rejected for: a path or file: address as a version, mixed-up sides, a full address as a page, too much (7 kinds)', bad.length === 0, bad.join(' | '));

  // ---------------------------------------------------------------------------- files sent with the job
  console.log('\n-- files sent with the job');
  const who = { GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@example.invalid', GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: 'test@example.invalid' };
  const git = (args, cwd) => run('git', args, { cwd, env: { ...process.env, ...who } });
  const bare = path.join(tmp, 'origin.git'), work = path.join(tmp, 'work'), runner = path.join(tmp, 'runner');
  await git(['init', '-q', '--bare', bare]);
  await git(['clone', '-q', bare, work]); await git(['clone', '-q', bare, runner]);
  const push = async (branch, files, link) => {
    await git(['checkout', '-q', '--orphan', branch], work);
    await git(['rm', '-rfq', '--ignore-unmatch', '.'], work);
    for (const [f, text] of Object.entries(files)) { await fs.mkdir(path.dirname(path.join(work, f)), { recursive: true }); await fs.writeFile(path.join(work, f), text); }
    if (link) await fs.symlink(link[1], path.join(work, link[0]));
    await git(['add', '-A', '.'], work); await git(['commit', '-q', '-m', branch], work); await git(['push', '-q', 'origin', `HEAD:refs/heads/${branch}`], work);
  };
  await push('bj-good', { 'before/index.html': '<p>one</p>', 'after/index.html': '<p>two</p>', 'after/img/My pic (1).svg': '<svg/>', 'README.md': 'not for the browser' });
  let dest = path.join(tmp, 'sent-good');
  const n = await fetchSent('good', dest, { repo: runner });
  check('files on the job\'s branch arrive: before/ and after/ only, folders and spaces in names kept', n === 3 && (await fs.readFile(path.join(dest, 'after', 'img', 'My pic (1).svg'), 'utf8')) === '<svg/>' && !(await exists(path.join(dest, 'README.md'))), String(n));
  await fs.writeFile(path.join(tmp, 'outside.txt'), 'machine-only');
  await push('bj-link', { 'before/index.html': '<p>one</p>', 'after/index.html': '<p>two</p>' }, ['before/leak.html', path.join(tmp, 'outside.txt')]);
  let said = await fetchSent('link', path.join(tmp, 'sent-link'), { repo: runner }).then(() => 'fetched', (e) => e.message);
  check('a branch holding a link instead of a file is refused whole', /not an ordinary file/.test(said), said);
  await push('bj-name', { 'before/index.html': '<p>one</p>', 'after/a;b$(x).html': '<p>two</p>' });
  said = await fetchSent('name', path.join(tmp, 'sent-name'), { repo: runner }).then(() => 'fetched', (e) => e.message);
  check('...and so is one with a file name that is not plain', /not an ordinary file with a plain name/.test(said), said);
  said = await fetchSent('nothing-here', path.join(tmp, 'sent-none'), { repo: runner }).then(() => 'fetched', (e) => e.message);
  check('a missing branch says the files were not found', /were not found \(branch bj-nothing-here\)/.test(said), said);
  said = await fetchSent('x:refs/heads/main', path.join(tmp, 'sent-odd'), { repo: runner }).then(() => 'fetched', (e) => e.message);
  check('a label that is not a plain name is refused before git sees it', /not a plain name/.test(said), said);

  // The little server the sent files are read through.
  await fs.symlink(path.join(tmp, 'outside.txt'), path.join(dest, 'before', 'link.html'));
  const server = await serveSent(dest);
  const get = (p) => new Promise((ok) => { const q = http.request({ host: '127.0.0.1', port: new URL(server.origin).port, path: p }, (res) => { let b = ''; res.on('data', (c) => { b += c; }); res.on('end', () => ok([res.statusCode, b])); }); q.end(); });
  const first = await get('/index.html');
  server.use('after');
  const second = await get('/index.html'), deep = await get('/img/My%20pic%20(1).svg');
  check('it serves one version at a time at the same address', first[0] === 200 && first[1] === '<p>one</p>' && second[1] === '<p>two</p>' && deep[0] === 200);
  const leaks = [];
  for (const p of ['/../before/index.html', '/%2e%2e/before/index.html', '/..%2fbefore/index.html', '/%2e%2e%2f%2e%2e%2foutside.txt', '/../../outside.txt', '/missing.css']) { const [status, body] = await get(p); if (status === 200 || /machine-only|one/.test(body)) leaks.push(`${p}: ${status}`); }
  server.use('before');
  const viaLink = await get('/link.html');
  check('...and nothing outside that version: not the other one, not a file above it, not through a link (7 ways tried)', leaks.length === 0 && viaLink[0] === 404 && !/machine-only/.test(viaLink[1]), [...leaks, `link: ${viaLink[0]}`].join(' | '));
  check('a file a page asks for that was not sent is noted', server.missing.some((x) => /missing\.css/.test(x)));
  await server.close();
}

await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
