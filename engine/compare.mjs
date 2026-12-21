// Before/after: what changed between two versions of a page, listed in words and marked on the pictures.
//
// Two things are taken of each version, under the same conditions: a description of what the page is made of
// (snapshotInPage: every visible element with its text, place, size and look) and a full-page picture (PNG, so
// nothing is lost to compression). compareVersions() then
//   1. pairs the elements of the two versions (same kind and text first, then what lies between by order);
//   2. says in words what differs for each pair: text, look, size, place; what was added and what was removed;
//      elements that were only pushed along by something else are grouped into one line;
//   3. checks the pictures of every pair that the description calls unchanged, each at its own place in its own
//      picture, so a picture or drawing whose content changed is found too;
//   4. marks each change with its number on both pictures and cuts a before|after close-up of it.
//
// Noise is not a change: at an edge a pixel counts only when it differs by more than half the edge's height
// (text smoothing, or the same thing drawn a fraction of a pixel off, stays under that), a place or size
// differing by one pixel is ignored, and an 8x8 cell must differ clearly (3 such pixels, or 10 of 255 levels on
// average). Text and boxes, whose look the description already states, may also sit up to two pixels off word by
// word, judged by lightness (onlyNudged); pictures, drawings and embedded pages may not.
//
// No browser is needed for the comparison itself: pictures are read and written with pngjs and jpeg-js.
import { PNG } from 'pngjs';
import jpeg from 'jpeg-js';

// ---------------------------------------------------------------------------- 1. what a page is made of
// Runs in the page. Elements are listed in document order; `p` is the index of the nearest listed ancestor.
export const snapshotInPage = (max = 2500) => {
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'META', 'LINK', 'TITLE', 'BR', 'WBR', 'SOURCE', 'TRACK', 'OPTION', 'OPTGROUP']);
  // Drawn as one thing: what is inside is not listed (the picture check covers it).
  const UNIT = new Set(['IMG', 'SVG', 'CANVAS', 'VIDEO', 'AUDIO', 'IFRAME', 'INPUT', 'TEXTAREA', 'SELECT', 'OBJECT', 'EMBED', 'METER', 'PROGRESS', 'HR']);
  const colour = (c) => {
    const m = /rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:[ ,/]+([\d.]+%?))?\)/.exec(c || '');
    if (!m) return c || '';
    const a = m[4] === undefined ? 1 : (m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]));
    if (a === 0) return 'none';
    const hex = '#' + [m[1], m[2], m[3]].map((v) => Math.round(Number(v)).toString(16).padStart(2, '0')).join('');
    return a < 1 ? `${hex} at ${Math.round(a * 100)}%` : hex;
  };
  const colours = (text) => String(text || '').replace(/rgba?\([^)]*\)/g, colour);
  const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
  const sx = scrollX, sy = scrollY, els = [];
  let cut = false;
  const walk = (list, parent) => {
    for (const el of list) {
      const tag = el.tagName.toUpperCase();
      if (SKIP.has(tag)) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none') continue;
      const r = el.getBoundingClientRect();
      const unit = UNIT.has(tag);
      let me = parent;
      if (cs.visibility !== 'hidden' && Number(cs.opacity) > 0.01 && r.width >= 1 && r.height >= 1) {
        const text = unit ? '' : [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.nodeValue).join(' ').replace(/\s+/g, ' ').trim();
        const sides = ['Top', 'Right', 'Bottom', 'Left'].map((s) => (parseFloat(cs[`border${s}Width`]) > 0 && cs[`border${s}Style`] !== 'none' ? `${cs[`border${s}Width`]} ${cs[`border${s}Style`]} ${colour(cs[`border${s}Color`])}` : 'none'));
        const border = sides.every((s) => s === sides[0]) ? sides[0] : sides.join(' / ');
        const bg = colour(cs.backgroundColor), bgImage = cs.backgroundImage === 'none' ? 'none' : colours(cs.backgroundImage).slice(0, 200);
        const paints = bg !== 'none' || bgImage !== 'none' || border !== 'none' || cs.boxShadow !== 'none' || tag === 'BODY' || tag === 'HTML';
        if (unit || text || paints) {
          if (els.length >= max) { cut = true; return; }
          const e = {
            tag: tag.toLowerCase(), kind: unit ? 'media' : text ? 'text' : 'box', text: clip(text, 600), p: parent,
            r: [Math.round(r.left + sx), Math.round(r.top + sy), Math.round(r.width), Math.round(r.height)],
            s: { bg, bgImage, border, radius: cs.borderRadius, shadow: colours(cs.boxShadow), opacity: cs.opacity, padding: cs.padding },
          };
          // What a reader sees there, words of inline children (links, emphasis, code) included: for naming it.
          if (text && el.children.length) { const full = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim(); if (full && full !== text) e.full = clip(full, 600); }
          if (cs.display === 'inline') e.inline = 1;
          if (el.id) e.id = clip(el.id, 60);
          const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean)[0] : '';
          if (cls) e.cls = clip(cls, 40);
          if (text || /^(INPUT|TEXTAREA|SELECT)$/.test(tag)) {
            Object.assign(e.s, { colour: colour(cs.color), font: cs.fontFamily.split(',')[0].trim().replace(/^["']|["']$/g, ''), size: cs.fontSize, weight: cs.fontWeight, slant: cs.fontStyle,
              line: cs.textDecorationLine, align: cs.textAlign, lineHeight: cs.lineHeight, spacing: cs.letterSpacing, case: cs.textTransform });
          }
          const label = el.getAttribute('aria-label') || el.getAttribute('alt') || el.getAttribute('title') || el.getAttribute('placeholder') || el.getAttribute('name') || '';
          if (label) e.label = clip(label.replace(/\s+/g, ' ').trim(), 80);
          const a = {};
          if (tag === 'IMG') a.picture = clip((el.currentSrc || el.src || '').replace(/^data:([^;,]+)[^]*$/, 'data:$1…'), 200);
          if (tag === 'A' && el.getAttribute('href') !== null) a.link = clip(el.getAttribute('href'), 200);
          if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag)) {
            a.type = el.type || '';
            if (el.type !== 'password' && el.type !== 'hidden') a.value = clip(String(el.value ?? ''), 80);   // what was typed into a password field is never read
            if (el.type === 'checkbox' || el.type === 'radio') a.ticked = el.checked ? 'yes' : 'no';
          }
          if (el.disabled) a.disabled = 'yes';
          if (Object.keys(a).length) e.a = a;
          me = els.length;
          els.push(e);
        }
      }
      if (!unit && !cut) walk(el.children, me);
    }
  };
  walk([document.documentElement], -1);
  const d = document.documentElement, b = document.body || d;
  return {
    title: document.title, url: location.href, pixelRatio: devicePixelRatio,
    page: [Math.max(d.scrollWidth, b.scrollWidth, d.clientWidth), Math.max(d.scrollHeight, b.scrollHeight, d.clientHeight)],
    elements: els, more: cut ? `only the first ${max} elements of the page are described` : null,
  };
};

// ---------------------------------------------------------------------------- 2. in words
const NOUN = {
  h1: 'heading', h2: 'heading', h3: 'heading', h4: 'heading', h5: 'heading', h6: 'heading', p: 'paragraph', a: 'link', button: 'button', img: 'image', svg: 'drawing',
  canvas: 'canvas', video: 'video', audio: 'audio player', iframe: 'embedded page', input: 'field', textarea: 'field', select: 'drop-down', li: 'list item', td: 'table cell',
  th: 'table heading', label: 'label', nav: 'navigation', header: 'header', footer: 'footer', body: 'page body', html: 'page', hr: 'line', figcaption: 'caption', blockquote: 'quote', summary: 'summary',
};
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
export function describe(e) {
  const noun = NOUN[e.tag] || (e.kind === 'text' ? 'text' : e.kind === 'media' ? e.tag : 'box');
  const where = e.tag + (e.id ? `#${e.id}` : e.cls ? `.${e.cls}` : '');
  const said = e.full || e.text || e.label || e.first || '';
  if (e.tag === 'body' || e.tag === 'html') return `the ${noun}`;
  if (!said) return `the ${noun} ${where}`;
  return `the ${noun} ${e.text || e.label ? '' : 'holding '}“${clip(said, 60)}” (${where})`;
}
const STYLE = {
  colour: 'text colour', bg: 'background', bgImage: 'background image', font: 'font', size: 'text size', weight: 'text weight', slant: 'slant', line: 'underline or strike-through',
  align: 'text alignment', lineHeight: 'line height', spacing: 'letter spacing', case: 'letter case', border: 'border', radius: 'corner rounding', shadow: 'shadow', opacity: 'opacity', padding: 'inner spacing',
};
const ATTR = { picture: 'picture address', link: 'link target', value: 'value', ticked: 'ticked', disabled: 'disabled', type: 'field type' };
const px = (n) => `${Math.abs(n)} px`;
// Two wordings side by side. Long ones are cut down to the part that differs, with a few words around it.
function wording(a, b, keep = 36, most = 150) {
  if (a.length <= most && b.length <= most) return `“${a}” → “${b}”`;
  let p = 0; while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let q = 0; while (q < a.length - p && q < b.length - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++;
  const part = (t) => {
    let from = Math.max(0, p - keep), to = Math.min(t.length, t.length - q + keep);
    if (from > 0) { const sp = t.indexOf(' ', from); if (sp >= 0 && sp < p) from = sp + 1; }
    if (to < t.length) { const sp = t.lastIndexOf(' ', to); if (sp > t.length - q) to = sp; }
    return `${from > 0 ? '…' : ''}${clip(t.slice(from, to), most)}${to < t.length ? '…' : ''}`;
  };
  return `“${part(a)}” → “${part(b)}”`;
}
const moved = (dx, dy) => [dx ? `${px(dx)} ${dx > 0 ? 'right' : 'left'}` : '', dy ? `${px(dy)} ${dy > 0 ? 'down' : 'up'}` : ''].filter(Boolean).join(' and ');

// Longest common run of equal keys, as pairs of indexes. Keys are small integers.
function common(A, B) {
  let start = 0, endA = A.length, endB = B.length;
  const pairs = [];
  while (start < endA && start < endB && A[start] === B[start]) { pairs.push([start, start]); start++; }
  const tail = [];
  while (endA > start && endB > start && A[endA - 1] === B[endB - 1]) { endA--; endB--; tail.push([endA, endB]); }
  const n = endA - start, m = endB - start;
  if (n && m) {
    const w = m + 1, t = new Uint16Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i * w + j] = A[start + i] === B[start + j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
    for (let i = 0, j = 0; i < n && j < m;) {
      if (A[start + i] === B[start + j]) { pairs.push([start + i, start + j]); i++; j++; } else if (t[(i + 1) * w + j] >= t[i * w + j + 1]) i++; else j++;
    }
  }
  return pairs.concat(tail.reverse());
}
const words = (s) => new Set(s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean));
function alike(a, b) {
  const A = words(a), B = words(b);
  if (!A.size || !B.size) return 0;
  let both = 0;
  for (const x of A) if (B.has(x)) both++;
  return both / (A.size + B.size - both);
}

// Pairs the elements of two snapshots. Returns { pairs: [[i, j]...], removed: [i...], added: [j...] }.
export function pairUp(before, after) {
  const ids = new Map();
  const num = (k) => { if (!ids.has(k)) ids.set(k, ids.size + 1); return ids.get(k); };
  // What an element without words of its own holds first: tells one box from the next.
  for (const list of [before, after]) for (let i = list.length - 1; i >= 0; i--) { const e = list[i]; const said = e.text || e.first || ''; if (said && e.p >= 0) list[e.p].first = said; }
  const exact = (e) => num(`${e.tag}\u0001${e.kind}\u0001${e.id || ''}\u0001${e.text || e.label || e.first || ''}`);
  const loose = (e) => num(`${e.tag}\u0001${e.kind}`);
  const pairs = common(before.map(exact), after.map(exact));
  const out = [], removed = [], added = [];
  let pi = 0, pj = 0;
  for (const [i, j] of [...pairs, [before.length, after.length]]) {
    const gi = [], gj = [];
    for (let k = pi; k < i; k++) gi.push(k);
    for (let k = pj; k < j; k++) gj.push(k);
    if (gi.length && gj.length) {
      // Between two sure pairs: what is left is paired when the two can be the same thing. Same kind of element,
      // and either wordless (boxes, pictures: by order), or resembling each other in words (a reworded sentence),
      // or carrying the same id. The pairing that keeps the order and the most resemblance wins.
      const worth = (b, a) => {
        if (loose(b) !== loose(a)) return 0;
        if (b.id && b.id === a.id) return 3;
        const tb = b.full || b.text, ta = a.full || a.text;
        if (!tb && !ta) return 1;
        if (!tb || !ta) return 0;
        const like = alike(tb, ta);
        return like >= 0.34 ? 1 + like : 0;
      };
      const n = gi.length, m = gj.length, took = new Set(), tookJ = new Set();
      if (n * m <= 400000) {
        const w = m + 1, t = new Float32Array((n + 1) * w);
        for (let x = n - 1; x >= 0; x--) for (let y = m - 1; y >= 0; y--) { const v = worth(before[gi[x]], after[gj[y]]); t[x * w + y] = Math.max(t[(x + 1) * w + y], t[x * w + y + 1], v ? t[(x + 1) * w + y + 1] + v : 0); }
        for (let x = 0, y = 0; x < n && y < m;) {
          const v = worth(before[gi[x]], after[gj[y]]);
          if (v && Math.abs(t[x * w + y] - (t[(x + 1) * w + y + 1] + v)) < 1e-4) { out.push([gi[x], gj[y]]); took.add(x); tookJ.add(y); x++; y++; } else if (t[(x + 1) * w + y] >= t[x * w + y + 1]) x++; else y++;
        }
      }
      // One thing of a kind left on each side, in the same parent and of the same class: the same thing with new
      // words (a renamed button, a new price).
      const left = (list, src, taken) => { const c = new Map(); list.forEach((k, x) => { if (!taken.has(x)) { const key = loose(src[k]); c.set(key, c.has(key) ? -1 : x); } }); return c; };
      const lb = left(gi, before, took), la = left(gj, after, tookJ);
      const partner = new Map(out);
      for (const [key, x] of lb) {
        const y = la.get(key);
        if (!(x >= 0 && y >= 0)) continue;
        const b = before[gi[x]], a = after[gj[y]];
        if ((b.cls || '') === (a.cls || '') && (b.p < 0 ? a.p < 0 : partner.get(b.p) === a.p)) { out.push([gi[x], gj[y]]); took.add(x); tookJ.add(y); }
      }
      gi.forEach((k, x) => { if (!took.has(x)) removed.push(k); });
      gj.forEach((k, y) => { if (!tookJ.has(y)) added.push(k); });
    } else { removed.push(...gi); added.push(...gj); }
    if (i < before.length) out.push([i, j]);
    pi = i + 1; pj = j + 1;
  }
  return { pairs: out.sort((a, b) => a[1] - b[1]), removed, added };
}

// ---------------------------------------------------------------------------- 3. pictures
const decode = (png) => (Buffer.isBuffer(png) ? PNG.sync.read(png) : png);
// The lightest and the darkest of each colour among the pixels within `rad` pixels of (x, y).
function around(P, x, y, rad = 1) {
  let r0 = 255, r1 = 0, g0 = 255, g1 = 0, b0 = 255, b1 = 0;
  for (let yy = Math.max(0, y - rad); yy <= y + rad && yy < P.height; yy++) {
    for (let xx = Math.max(0, x - rad); xx <= x + rad && xx < P.width; xx++) {
      const k = (yy * P.width + xx) * 4, r = P.data[k], g = P.data[k + 1], b = P.data[k + 2];
      if (r < r0) r0 = r; if (r > r1) r1 = r; if (g < g0) g0 = g; if (g > g1) g1 = g; if (b < b0) b0 = b; if (b > b1) b1 = b;
    }
  }
  return [r0, r1, g0, g1, b0, b1];
}
const within = (P, i, n, slack = 12) => P.data[i] >= n[0] - slack && P.data[i] <= n[1] + slack && P.data[i + 1] >= n[2] - slack && P.data[i + 1] <= n[3] + slack && P.data[i + 2] >= n[4] - slack && P.data[i + 2] <= n[5] + slack;
// Smoothing, or the same thing drawn up to half a pixel off? At an edge that changes a pixel by at most half the
// edge's height, and leaves it a blend of the colours that were around it. Something new, something gone or
// another colour does one or the other: changes it by the whole height, or to a colour that was not there.
function onlySmoothing(A, i, ax, ay, B, j, bx, by, d) {
  const na = around(A, ax, ay), nb = around(B, bx, by);
  const height = Math.max(na[1] - na[0], na[3] - na[2], na[5] - na[4], nb[1] - nb[0], nb[3] - nb[2], nb[5] - nb[4]);
  return d <= 8 + height / 2 && (within(B, j, na) || within(A, i, nb));
}
// The same letters set a pixel or two to the side? Browsers place each word on whole pixels or on fractions of
// one, and sub-pixel smoothing (ClearType) colours the edges of a letter by where it falls, so the same text in
// the same font can differ pixel by pixel between two loads. What stays the same is how light or dark the
// picture is around each point. So both pictures are reduced to their lightness, softened over 3x3 pixels, and a
// point counts only if its lightness is found nowhere within two pixels of it in the other picture. Another
// letter shape, a line that was not there or a new picture is found; another colour of the same lightness is
// not, which is why this is used only where the description states the colours (text and boxes).
const softened = new WeakMap();
function soft(P) {
  let plane = softened.get(P);
  if (plane) return plane;
  const w = P.width, h = P.height, luma = new Uint8Array(w * h);
  for (let k = 0, i = 0; k < w * h; k++, i += 4) luma[k] = (P.data[i] * 77 + P.data[i + 1] * 150 + P.data[i + 2] * 29) >> 8;
  plane = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - 1), y1 = Math.min(h - 1, y + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - 1), x1 = Math.min(w - 1, x + 1);
      let sum = 0;
      for (let yy = y0; yy <= y1; yy++) for (let xx = x0; xx <= x1; xx++) sum += luma[yy * w + xx];
      plane[y * w + x] = sum / ((y1 - y0 + 1) * (x1 - x0 + 1));
    }
  }
  softened.set(P, plane);
  return plane;
}
function foundNear(v, plane, P, x, y, rad = 2, slack = 14) {
  let lo = 255, hi = 0;
  for (let yy = Math.max(0, y - rad); yy <= y + rad && yy < P.height; yy++) for (let xx = Math.max(0, x - rad); xx <= x + rad && xx < P.width; xx++) { const q = plane[yy * P.width + xx]; if (q < lo) lo = q; if (q > hi) hi = q; }
  return v >= lo - slack && v <= hi + slack;
}
function onlyNudged(A, ax, ay, B, bx, by) {
  const sa = soft(A), sb = soft(B);
  return foundNear(sa[ay * A.width + ax], sb, B, bx, by) && foundNear(sb[by * B.width + bx], sa, A, ax, ay);
}
// Compares one area of A (at ax, ay) with the same-sized area of B (at bx, by), skipping `holes` (rectangles
// relative to the area). Returns null when they show the same, else { cells, box: [x, y, w, h] within the area }.
// strict: smoothing is not set aside (used to say "no difference to see" only when there is none at all).
// nudge: for text and boxes, whose description already says what they should look like: see onlyNudged.
export function areaDiffers(A, B, ax, ay, bx, by, w, h, holes = [], { strict = false, nudge = false, cell = 8 } = {}) {
  w = Math.min(w, A.width - ax, B.width - bx); h = Math.min(h, A.height - ay, B.height - by);
  if (w <= 0 || h <= 0) return null;
  let cells = 0, x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let cy = 0; cy < h; cy += cell) {
    for (let cx = 0; cx < w; cx += cell) {
      const ex = Math.min(w, cx + cell), ey = Math.min(h, cy + cell);
      if (holes.some((o) => cx < o[0] + o[2] && ex > o[0] && cy < o[1] + o[3] && ey > o[1])) continue;
      let sum = 0, strong = 0;
      for (let y = cy; y < ey; y++) {
        for (let x = cx; x < ex; x++) {
          const i = ((ay + y) * A.width + ax + x) * 4, j = ((by + y) * B.width + bx + x) * 4;
          const d = Math.max(Math.abs(A.data[i] - B.data[j]), Math.abs(A.data[i + 1] - B.data[j + 1]), Math.abs(A.data[i + 2] - B.data[j + 2]));
          if (d <= 6) continue;
          if (!strict && onlySmoothing(A, i, ax + x, ay + y, B, j, bx + x, by + y, d)) continue;
          if (nudge && onlyNudged(A, ax + x, ay + y, B, bx + x, by + y)) continue;
          sum += d;
          if (d > 40) strong++;
        }
      }
      if (strong >= 3 || sum / ((ex - cx) * (ey - cy)) > 10) { cells++; x0 = Math.min(x0, cx); y0 = Math.min(y0, cy); x1 = Math.max(x1, ex); y1 = Math.max(y1, ey); }
    }
  }
  return cells ? { cells, box: [x0, y0, x1 - x0, y1 - y0] } : null;
}

// A 5x7 typeface for the marks: the digits, the four signs and the letters of BEFORE and AFTER.
const GLYPHS = {
  0: '01110100011001110101110011000101110', 1: '00100011000010000100001000010001110', 2: '01110100010000100010001000100011111', 3: '11110000010000101110000010000111110',
  4: '00010001100101010010111110001000010', 5: '11111100001111000001000011000101110', 6: '00110010001000011110100011000101110', 7: '11111000010001000100010000100001000',
  8: '01110100011000101110100011000101110', 9: '01110100011000101111000010001001100', '+': '00000001000010011111001000010000000', '-': '00000000000000011111000000000000000',
  '~': '00000000000100010101000100000000000', '>': '01000001000001000001000100010001000', B: '11110100011000111110100011000111110', E: '11111100001000011110100001000011111',
  F: '11111100001000011110100001000010000', O: '01110100011000110001100011000101110', R: '11110100011000111110101001001010001', A: '01110100011000111111100011000110001',
  T: '11111001000010000100001000010000100', ' ': '00000000000000000000000000000000000',
};
const INK = { '+': [10, 125, 50], '-': [198, 40, 40], '~': [176, 92, 0], '>': [60, 80, 200] };
function fill(img, x, y, w, h, c) {
  const x1 = Math.min(img.width, Math.round(x + w)), y1 = Math.min(img.height, Math.round(y + h));
  for (let yy = Math.max(0, Math.round(y)); yy < y1; yy++) for (let xx = Math.max(0, Math.round(x)); xx < x1; xx++) { const i = (yy * img.width + xx) * 4; img.data[i] = c[0]; img.data[i + 1] = c[1]; img.data[i + 2] = c[2]; img.data[i + 3] = 255; }
}
function write(img, x, y, text, s, c) {
  for (const ch of String(text)) {
    const g = GLYPHS[ch] || GLYPHS[' '];
    for (let k = 0; k < 35; k++) if (g[k] === '1') fill(img, x + (k % 5) * s, y + Math.floor(k / 5) * s, s, s, c);
    x += 6 * s;
  }
}
// How busy an area of a picture is: 0 for a flat colour. Sampled, on the picture without marks.
function busy(img, x, y, w, h) {
  let n = 0, sr = 0, sg = 0, sb = 0, qr = 0, qg = 0, qb = 0;
  for (let yy = Math.max(0, y); yy < Math.min(img.height, y + h); yy += 2) for (let xx = Math.max(0, x); xx < Math.min(img.width, x + w); xx += 2) {
    const i = (yy * img.width + xx) * 4, r = img.data[i], g = img.data[i + 1], b = img.data[i + 2];
    n++; sr += r; sg += g; sb += b; qr += r * r; qg += g * g; qb += b * b;
  }
  return n ? (qr + qg + qb - (sr * sr + sg * sg + sb * sb) / n) / n : 0;
}
// A frame around [x, y, w, h] with a tab holding the change's number and sign. The tab goes beside the frame
// where the picture (`plain`, without marks) is emptiest and no other tab is, so that it covers as little as can be.
function mark(img, plain, tabs, [x, y, w, h], n, sign, s) {
  const c = INK[sign], t = Math.max(2, s);
  x -= t; y -= t; w += 2 * t; h += 2 * t;
  fill(img, x, y, w, t, c); fill(img, x, y + h - t, w, t, c); fill(img, x, y, t, h, c); fill(img, x + w - t, y, t, h, c);
  const label = `${n}${sign}`, lw = label.length * 6 * s + s, lh = 9 * s;
  const spots = [[x - lw, y], [x, y - lh], [x + w, y], [x, y + h], [x + w - lw, y - lh], [x - lw, y + h - lh], [x, y]]
    .filter(([lx, ly]) => lx >= 0 && ly >= 0 && lx + lw <= img.width && ly + lh <= img.height);
  let best = [Math.max(0, Math.min(x, img.width - lw)), Math.max(0, Math.min(y, img.height - lh))], least = Infinity;
  spots.forEach(([lx, ly], k) => {
    const onTab = tabs.some((o) => lx < o[0] + lw + 60 * s && lx + lw > o[0] && ly < o[1] + lh && ly + lh > o[1] && lx < o[0] + o[2]);
    const cost = busy(plain, lx, ly, lw, lh) + (onTab ? 1e6 : 0) + k;   // earlier spots win a tie
    if (cost < least) { least = cost; best = [lx, ly]; }
  });
  tabs.push([best[0], best[1], lw]);
  fill(img, best[0], best[1], lw, lh, c);
  write(img, best[0] + s, best[1] + s, label, s, [255, 255, 255]);
}
const blank = (w, h, c = [255, 255, 255]) => { const img = { width: w, height: h, data: Buffer.alloc(w * h * 4, 255) }; if (c[0] !== 255 || c[1] !== 255 || c[2] !== 255) fill(img, 0, 0, w, h, c); return img; };
function paste(to, from, sx, sy, w, h, dx, dy) {
  for (let y = 0; y < h; y++) {
    if (sy + y < 0 || sy + y >= from.height || dy + y >= to.height) continue;
    const a = Math.max(0, sx), b = Math.min(from.width, sx + w);
    if (b > a) from.data.copy(to.data, ((dy + y) * to.width + dx + a - sx) * 4, ((sy + y) * from.width + a) * 4, ((sy + y) * from.width + b) * 4);
  }
}
const toJpeg = (img, quality = 80) => jpeg.encode({ data: img.data, width: img.width, height: img.height }, quality).data;

// ---------------------------------------------------------------------------- the comparison
// before, after: { snap (from snapshotInPage), png (Buffer) }. again: a second take of the before version, when
// one was made: what differs between the two takes is the page's own movement and is listed apart.
// bases: [where the before version lives, where the after version lives] (addresses ending in "/"), when they
// are web addresses: an address inside the page that differs only by that is the same address.
export function compareVersions(before, after, { again = null, maxCloseUps = 24, bases = null } = {}) {
  const A = decode(before.png), B = decode(after.png);
  const core = diff(before.snap, after.snap, A, B, bases);
  let unsteady = [];
  if (again) {
    // The same version twice: anything found here changes by itself (a clock, a rotating banner, an advert).
    const self = diff(before.snap, again.snap, A, decode(again.png), null);
    const shaky = new Set(self.changes.flatMap((c) => c.from ?? []));
    const boxes = self.changes.map((c) => c.before || c.after).filter(Boolean);
    const overlaps = (r) => r && boxes.some((o) => r[0] < o[0] + o[2] && r[0] + r[2] > o[0] && r[1] < o[1] + o[3] && r[1] + r[3] > o[1]);
    unsteady = core.changes.filter((c) => (c.from ?? []).some((i) => shaky.has(i)) || (c.kind === 'looks' && overlaps(c.before)));
    core.changes = core.changes.filter((c) => !unsteady.includes(c));
    if (self.pageNote && core.pageNote) { unsteady.push({ kind: 'page', line: core.pageNote }); core.pageNote = null; }
  }
  // What changed comes first, in reading order; what only moved comes after it.
  core.changes = [...core.changes.filter((c) => c.kind !== 'moved'), ...core.changes.filter((c) => c.kind === 'moved')];
  core.changes.forEach((c, k) => { c.n = k + 1; });
  const scale = before.snap.pixelRatio || 1, s = scale >= 1.5 ? 3 : 2;
  const dev = (r) => r.map((v) => Math.round(v * scale));
  const closeUps = [];
  for (const c of core.changes.slice(0, maxCloseUps)) closeUps.push({ n: c.n, jpeg: closeUp(A, B, c, dev, s) });
  const mb = { width: A.width, height: A.height, data: Buffer.from(A.data) }, ma = { width: B.width, height: B.height, data: Buffer.from(B.data) };
  const tabsB = [], tabsA = [];
  for (const c of [...core.changes].reverse()) {   // the first changes last, so their marks lie on top
    if (c.before && c.kind !== 'added' && c.kind !== 'moved') mark(mb, A, tabsB, dev(c.before), c.n, c.sign, s);
    if (c.after && c.kind !== 'removed') mark(ma, B, tabsA, dev(c.after), c.n, c.sign, s);
  }
  const counts = {};
  for (const c of core.changes) counts[c.kind] = (counts[c.kind] || 0) + 1;
  return {
    same: core.changes.length === 0 && !core.pageNote, counts, changes: core.changes.map(({ from, ...c }) => c), pageNote: core.pageNote,
    unsteady: unsteady.map((c) => c.line), notes: core.notes,
    sameHome: bases && bases[0] !== bases[1] ? `Addresses inside the page that differ only by where each version lives (${bases[0]} and ${bases[1]}) are counted as the same.` : null,
    pictures: { before: toJpeg(A), after: toJpeg(B), beforeMarked: toJpeg(mb), afterMarked: toJpeg(ma) }, closeUps,
  };
}

function diff(sa, sb, A, B, bases) {
  const ea = sa.elements, eb = sb.elements, scale = sa.pixelRatio || 1;
  const { pairs, removed, added } = pairUp(ea, eb);
  const changes = [], notes = [];
  if (sa.more) notes.push(`before: ${sa.more}`);
  if (sb.more) notes.push(`after: ${sb.more}`);
  if (A.height !== Math.round(sa.page[1] * scale) && A.height < Math.round(sa.page[1] * scale) - 2) notes.push(`the before picture stops at ${Math.round(A.height / scale)} px of a ${sa.page[1]} px page; below that only the description is compared`);
  if (B.height < Math.round(sb.page[1] * scale) - 2) notes.push(`the after picture stops at ${Math.round(B.height / scale)} px of a ${sb.page[1]} px page; below that only the description is compared`);
  const partnerOfA = new Map(pairs), partnerOfB = new Map(pairs.map(([i, j]) => [j, i]));
  const shift = new Map();   // after index -> [dx, dy, resized]
  for (const [i, j] of pairs) { const a = ea[i].r, b = eb[j].r; shift.set(j, [b[0] - a[0], b[1] - a[1], Math.abs(b[2] - a[2]) > 1 || Math.abs(b[3] - a[3]) > 1]); }
  // A parent whose listed children were added, removed, resized or moved inside it cannot have "its own part"
  // of the picture compared: the holes left for the children differ.
  const unsure = new Set();
  for (const j of added) if (eb[j].p >= 0) unsure.add(eb[j].p);
  for (const i of removed) if (ea[i].p >= 0 && partnerOfA.has(ea[i].p)) unsure.add(partnerOfA.get(ea[i].p));
  for (const [, j] of pairs) {
    const p = eb[j].p;
    if (p < 0) continue;
    const mine = shift.get(j), theirs = shift.get(p);
    if (!theirs || mine[2] || Math.abs(mine[0] - theirs[0]) > 1 || Math.abs(mine[1] - theirs[1]) > 1) unsure.add(p);
  }
  const kids = new Map();
  eb.forEach((e, j) => { if (e.p >= 0) { if (!kids.has(e.p)) kids.set(e.p, []); kids.get(e.p).push(j); } });
  // An address inside the page that differs only by where its version lives is the same address.
  const home = (v, k) => (bases && bases[0] !== bases[1] && typeof v === 'string' && v.startsWith(bases[k]) ? `\u0001${v.slice(bases[k].length)}` : v);
  // What is different about a pair by its description alone.
  const own = (a, b) => {
    const d = [];
    if ((a.text || '') !== (b.text || '')) d.push(`text ${wording(a.full || a.text || '', b.full || b.text || '')}`);
    if ((a.label || '') !== (b.label || '') && !a.text && !b.text) d.push(`name “${a.label || ''}” → “${b.label || ''}”`);
    for (const k of Object.keys(ATTR)) if (home(a.a?.[k] ?? '', 0) !== home(b.a?.[k] ?? '', 1)) d.push(`${ATTR[k]} ${a.a?.[k] || '(none)'} → ${b.a?.[k] || '(none)'}`);
    for (const k of Object.keys(STYLE)) if (a.s[k] !== undefined && b.s[k] !== undefined && home(a.s[k], 0) !== home(b.s[k], 1)) d.push(`${STYLE[k]} ${a.s[k]} → ${b.s[k]}`);
    return d;
  };
  // Cause and consequence: an element that holds something that was added, removed, reworded, restyled or
  // resized changes size because of it. Its new size is then not a change of its own. (Elements are in document
  // order, so going backwards meets every element after all that it holds.)
  const inner = new Set(), told = new Map();
  for (const j of added) if (eb[j].p >= 0) inner.add(eb[j].p);
  for (const i of removed) if (ea[i].p >= 0 && partnerOfA.has(ea[i].p)) inner.add(partnerOfA.get(ea[i].p));
  for (const [i, j] of [...pairs].sort((x, y) => y[1] - x[1])) {
    const d = own(ea[i], eb[j]);
    told.set(j, d);
    if (eb[j].p >= 0 && (d.length || inner.has(j) || shift.get(j)[2])) inner.add(eb[j].p);
  }
  const pushed = new Map();   // "dx,dy" -> pairs that only moved
  const onlyMoved = new Set();
  const keyOf = (dx, dy) => `${Math.abs(dx) > 1 ? dx : 0},${Math.abs(dy) > 1 ? dy : 0}`;
  const sharing = new Map();  // how many elements moved by the same amount: three or more were pushed along together
  for (const [dx, dy] of shift.values()) sharing.set(keyOf(dx, dy), (sharing.get(keyOf(dx, dy)) || 0) + 1);
  for (const [i, j] of pairs) {
    const a = ea[i], b = eb[j], [dx, dy] = shift.get(j), details = [...told.get(j)];
    let resized = shift.get(j)[2];
    // Not a change of its own: a new size that follows from what is inside (see above), from its own new words,
    // or, for the page and its body, from anything at all.
    // Nor is the new outline of a run of text (a link, an emphasis) whose line now breaks elsewhere.
    if (resized && (inner.has(j) || (a.text || '') !== (b.text || '') || b.tag === 'html' || b.tag === 'body' || (a.inline && b.inline && a.kind === 'text' && b.kind === 'text'))) resized = false;
    if (resized) {
      const dw = b.r[2] - a.r[2], dh = b.r[3] - a.r[3];
      details.push(`size ${a.r[2]}×${a.r[3]} → ${b.r[2]}×${b.r[3]} px (${[Math.abs(dw) > 1 ? `${px(dw)} ${dw > 0 ? 'wider' : 'narrower'}` : '', Math.abs(dh) > 1 ? `${px(dh)} ${dh > 0 ? 'taller' : 'shorter'}` : ''].filter(Boolean).join(', ')})`);
    }
    const far = Math.abs(dx) > 1 || Math.abs(dy) > 1, up = shift.get(b.p);
    // Worth a word beside another change only when it moved by itself: not with what holds it, not with many
    // others, and not because its own words changed.
    const alone = far && sharing.get(keyOf(dx, dy)) < 3 && (a.text || '') === (b.text || '') && !(up && Math.abs(up[0] - dx) <= 1 && Math.abs(up[1] - dy) <= 1);
    // The picture, each at its own place: only where the two areas are the same size and the children sit alike.
    let seen = null, checked = false, strictly = () => null;
    if (!shift.get(j)[2] && !unsure.has(j) && (a.text || '') === (b.text || '')) {
      const holes = (kids.get(j) || []).map((k) => { const r = eb[k].r; return [(r[0] - b.r[0]) * scale - 1, (r[1] - b.r[1]) * scale - 1, r[2] * scale + 2, r[3] * scale + 2]; });
      const w = Math.round(Math.min(a.r[2], b.r[2]) * scale), h = Math.round(Math.min(a.r[3], b.r[3]) * scale);
      const ax = Math.round(a.r[0] * scale), ay = Math.round(a.r[1] * scale), bx = Math.round(b.r[0] * scale), by = Math.round(b.r[1] * scale);
      if (ax >= 0 && ay >= 0 && bx >= 0 && by >= 0 && ay + h <= A.height && by + h <= B.height) {
        checked = true;
        const nudge = b.kind !== 'media';
        seen = areaDiffers(A, B, ax, ay, bx, by, w, h, holes, { nudge });
        strictly = () => areaDiffers(A, B, ax, ay, bx, by, w, h, holes, { strict: true });
        // Places are whole pixels; the same thing can sit one pixel off in one of the pictures and be no different.
        for (const [ox, oy] of seen ? [[1, 0], [-1, 0], [0, 1], [0, -1]] : []) if (bx + ox >= 0 && by + oy >= 0 && !areaDiffers(A, B, ax, ay, bx + ox, by + oy, w - 1, h - 1, holes, { nudge })) { seen = null; break; }
      }
    }
    if (details.length) {
      if (alone) details.push(`moved ${moved(Math.abs(dx) > 1 ? dx : 0, Math.abs(dy) > 1 ? dy : 0)}`);
      if (checked && !seen && !strictly()) details.push('no difference to see in the picture');
      changes.push({ kind: 'changed', sign: '~', from: [i], element: describe(b), before: a.r, after: b.r, details, line: `Changed: ${describe(b)}: ${details.join('; ')}.` });
    } else if (seen) {
      const box = seen.box.map((v) => Math.round(v / scale));
      const what = b.kind === 'media' ? 'the picture itself is different (same address, size and place in the page)' : 'it is drawn differently, though its text, size and styles are the same';
      changes.push({ kind: 'looks', sign: '~', from: [i], element: describe(b), before: [a.r[0] + box[0], a.r[1] + box[1], box[2], box[3]], after: [b.r[0] + box[0], b.r[1] + box[1], box[2], box[3]], details: [what],
        line: `Looks different: ${describe(b)}: ${what}${alone ? `; also moved ${moved(Math.abs(dx) > 1 ? dx : 0, Math.abs(dy) > 1 ? dy : 0)}` : ''}.` });
    } else if (far) {
      onlyMoved.add(j);
      // Inside something that only moved too: part of that move, whatever its own amount (text that wrapped anew).
      let top = b.p;
      while (top >= 0 && !onlyMoved.has(top)) top = eb[top].p;
      const key = top >= 0 ? eb[top].group : keyOf(dx, dy);
      b.group = key;
      if (!pushed.has(key)) pushed.set(key, []);
      pushed.get(key).push([i, j]);
    }
  }
  // Added and removed: the outermost element of each new or lost part, with a count of what it holds.
  const group = (list, els, partner) => {
    const set = new Set(list), tops = [];
    for (const k of list) {
      let p = els[k].p;
      while (p >= 0 && !set.has(p)) p = partner.has(p) ? -1 : els[p].p;   // stop at the first ancestor that still exists on both sides
      if (p >= 0) { const top = tops.find((t) => t.all.includes(p)); if (top) { top.all.push(k); continue; } }
      tops.push({ k, all: [k] });
    }
    return tops;
  };
  for (const t of group(added, eb, partnerOfB)) {
    const e = eb[t.k], inside = t.all.length - 1;
    changes.push({ kind: 'added', sign: '+', element: describe(e), before: null, after: e.r, details: [], line: `Added: ${describe(e)}, ${e.r[2]}×${e.r[3]} px${inside ? `, with ${inside} more element${inside > 1 ? 's' : ''} inside` : ''}.` });
  }
  for (const t of group(removed, ea, partnerOfA)) {
    const e = ea[t.k], inside = t.all.length - 1;
    changes.push({ kind: 'removed', sign: '-', from: t.all, element: describe(e), before: e.r, after: null, details: [], line: `Removed: ${describe(e)}, ${e.r[2]}×${e.r[3]} px${inside ? `, with ${inside} more element${inside > 1 ? 's' : ''} inside` : ''}.` });
  }
  for (const [key, list] of pushed) {
    const [dx, dy] = key.split(',').map(Number), [i, j] = list[0];
    changes.push({ kind: 'moved', sign: '>', from: list.map((p) => p[0]), element: describe(eb[j]), before: ea[i].r, after: eb[j].r, details: [], count: list.length,
      line: list.length === 1 ? `Moved: ${describe(eb[j])}, ${moved(dx, dy)}.` : `Pushed along: ${list.length} elements ${moved(dx, dy)}, from ${describe(eb[j])} on.` });
  }
  const at = (c) => c.after || c.before;
  changes.sort((x, y) => at(x)[1] - at(y)[1] || at(x)[0] - at(y)[0]);
  const page = [];
  if ((sa.title || '') !== (sb.title || '')) page.push(`The page title changed: “${sa.title || ''}” → “${sb.title || ''}”.`);
  const dh = sb.page[1] - sa.page[1], dw = sb.page[0] - sa.page[0];
  if (Math.abs(dh) > 1) page.push(`The page is ${px(dh)} ${dh > 0 ? 'taller' : 'shorter'} (${sa.page[1]} → ${sb.page[1]} px).`);
  if (Math.abs(dw) > 1) page.push(`The page is ${px(dw)} ${dw > 0 ? 'wider' : 'narrower'} (${sa.page[0]} → ${sb.page[0]} px).`);
  return { changes, pageNote: page.join(' ') || null, notes };
}

// One change, close up: the before picture on the left, the after picture on the right (one side only for
// something added or removed).
function closeUp(A, B, c, dev, s) {
  const pad = 24 * s, maxW = 520 * s, maxH = 420 * s, cap = 11 * s;
  const cut = (r) => { const [x, y, w, h] = dev(r); return [Math.max(0, x - pad), Math.max(0, y - pad), Math.min(w + 2 * pad, maxW), Math.min(h + 2 * pad, maxH)]; };
  const sides = [c.before && c.kind !== 'added' ? ['BEFORE', A, cut(c.before)] : null, c.after && c.kind !== 'removed' ? ['AFTER', B, cut(c.after)] : null].filter(Boolean);
  const gap = 6 * s, w = sides.reduce((n, x) => n + x[2][2], 0) + gap * (sides.length - 1), h = Math.max(...sides.map((x) => x[2][3])) + cap;
  const out = blank(w, h, [245, 245, 245]);
  let x = 0;
  for (const [name, img, [sx, sy, sw, sh]] of sides) {
    fill(out, x, 0, sw, cap, [40, 40, 40]);
    write(out, x + 2 * s, 2 * s, name, s, [255, 255, 255]);
    paste(out, img, sx, sy, sw, sh, x, cap);
    x += sw + gap;
  }
  return toJpeg(out, 85);
}

// The list, for people and chats: changes.md.
export function report(result, { title, before, after, conditions }) {
  const L = [`# Before / after: ${title}`, '', `- Before: ${before}`, `- After: ${after}`];
  if (conditions) L.push(`- Conditions, the same for both: ${conditions}`);
  const c = result.counts, n = result.changes.length, real = n - (c.moved || 0);
  const parts = [['added', 'added +'], ['removed', 'removed −'], ['changed', 'changed ~'], ['looks', 'looking different ~']].filter(([k]) => c[k]).map(([k, said]) => `${c[k]} ${said}`);
  L.push('', result.same ? '**No differences found.**' : `**${real} change${real === 1 ? '' : 's'}**${parts.length ? ` (${parts.join(', ')})` : ''}${c.moved ? `; ${c.moved} more line${c.moved === 1 ? '' : 's'} for what only moved >` : ''}`, '');
  if (result.pageNote) L.push(result.pageNote, '');
  // The same change in several places (a word restyled wherever it stands) is said once, with all its numbers.
  const said = new Map();
  for (const ch of result.changes) { if (!said.has(ch.line)) said.set(ch.line, []); said.get(ch.line).push(ch); }
  const lines = (kind) => [...said.values()].filter((g) => (g[0].kind === 'moved') === kind).map((g) => `${g[0].n}. ${g[0].sign === '-' ? '−' : g[0].sign} ${g.length > 1 ? `In ${g.length} places (marks ${g.map((x) => x.n).join(', ')}): ` : ''}${g[0].line}`);
  L.push(...lines(false));
  const onlyMoved = lines(true);
  if (onlyMoved.length) L.push('', 'Only moved, nothing else about them changed (most often pushed along by a change above):', ...onlyMoved.slice(0, 8), ...(onlyMoved.length > 8 ? [`…and ${onlyMoved.length - 8} more of the kind, all in changes.json and marked on after-marked.jpg.`] : []));
  if (result.sameHome) L.push('', result.sameHome);
  if (result.unsteady.length) L.push('', 'Not counted, because the same differed between two loads of the before version (the page changes by itself there):', ...result.unsteady.map((l) => `- ${l}`));
  if (result.notes.length) L.push('', 'Limits of this comparison:', ...result.notes.map((l) => `- ${l}`));
  if (n) L.push('', `Pictures: before-marked.jpg (what was removed − and changed ~, where it was), after-marked.jpg (added +, changed ~, moved >), changes/NN.jpg (change NN close up: before on the left, after on the right${n > result.closeUps.length ? `; the first ${result.closeUps.length} only` : ''}).`);
  return L.join('\n') + '\n';
}
