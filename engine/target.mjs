// Which thing a step means, and what a finger put there would touch.
//
// A step names its target by words ('tap "Share"'), by a number from observe, by a selector or by a place. A finger
// touches whatever is on top at that place. So before a step acts:
//   - of several things that carry the words, the one a finger can reach is meant (session.mjs: whichOf);
//   - a target whose middle is covered is touched where it is free, if it is free anywhere;
//   - words that nothing shows (behind something painted, or fully transparent) are not acted on: the step says
//     what is in front instead of touching that;
//   - the result names what was touched.
//
// "judge" and "sayAt" run inside the page (they are sent there whole, so they use nothing from this file).

// Things that carry words without showing them as text: an icon button's name, a picture's description, a field's
// hint. Looked at only when no words on the screen fit.
export const NAMED = '[aria-label], [title], [alt], [placeholder]';

// For each element: can a finger reach it, and where?
//   { state: 'seen', fx, fy }        free at that place (fractions of its box)
//   { state: 'off' }                 outside the window (it is scrolled to first, and judged again)
//   { state: 'through', cover }      something lies over all of it that paints nothing there (a link stretched over
//                                    a card, a see-through control): the words show, the touch goes to that
//   { state: 'behind', cover, ref }  something painted is in front of all of it
//   { state: 'unseen' }              fully transparent
//   { state: 'folded' }              in a part of the page that is folded away (some browsers still give it a size)
// Words that a control keeps for screen readers under its own icon (an icon button's "Search", one pixel in size or
// fully transparent) are that control's words: a touch there presses it, so they count as reachable.
//   null                             (with arg.words) its name does not carry the words
// plus self (what the element is, in words), w and h (its size), and exact (it reads just the words asked for).
export const judge = (els, arg) => {
  const up = (n) => (n.parentNode instanceof ShadowRoot ? n.parentNode.host : n.parentElement);
  const holds = (a, b) => { for (let e = b; e; e = up(e)) if (e === a) return true; return false; };
  const top = (x, y) => { let e = document.elementFromPoint(x, y); while (e && e.shadowRoot) { const d = e.shadowRoot.elementFromPoint(x, y); if (!d || d === e) break; e = d; } return e; };
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const CONTROL = 'a[href],button,input,select,textarea,summary,label,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=radio],[role=switch],[role=dialog],dialog,[onclick]';
  const say = (el) => {
    let c = el;
    for (let e = el; e && e !== document.body && e !== document.documentElement; e = up(e)) if (e.matches && e.matches(CONTROL)) { c = e; break; }
    const tag = c.tagName.toLowerCase(), type = (c.getAttribute('type') || '').toLowerCase();
    const kind = c.getAttribute('role') || ({ a: 'link', button: 'button', select: 'list', textarea: 'text field', summary: 'button', img: 'picture', label: 'label', dialog: 'dialog', iframe: 'frame' })[tag]
      || (tag === 'input' ? (['button', 'submit', 'reset', 'image'].includes(type) ? 'button' : ['checkbox', 'radio', 'range', 'file', 'color'].includes(type) ? type : 'text field') : null);
    // Never what was typed into a field: only what the page itself calls it.
    const typed = tag === 'textarea' || tag === 'select' || (tag === 'input' && !['button', 'submit', 'reset'].includes(type));
    const name = norm(c.getAttribute('aria-label') || (typed ? c.getAttribute('placeholder') || (c.labels && c.labels[0] && c.labels[0].innerText) || c.getAttribute('name') : c.innerText || c.value)
      || c.getAttribute('alt') || (c.querySelector && c.querySelector('img[alt]') && c.querySelector('img[alt]').alt) || c.getAttribute('title')).slice(0, 50);
    let ref = null;
    for (let e = c; e; e = up(e)) if (e.getAttribute && e.getAttribute('data-bridge-ref')) { ref = Number(e.getAttribute('data-bridge-ref')); break; }
    return { words: `${kind || `<${tag}>`}${name ? ` "${name}"` : ''}${ref ? ` (element ${ref})` : ''}`, ref };
  };
  // Does what lies on top paint anything at that place? A link stretched over a card and a control made
  // see-through do not; a button, a bar, a sheet, a picture and a dimming layer do.
  const paints = (t, el, x, y) => {
    if (opacity(t) < 0.05) return false;
    for (let e = t; e && !holds(e, el); e = up(e)) {
      const cs = getComputedStyle(e);
      const a = /^rgba?\(([^)]+)\)/.exec(cs.backgroundColor || '');
      const alpha = a ? (a[1].split(/[,/]/).length > 3 ? Number(a[1].split(/[,/]/)[3]) : 1) : 0;
      if (alpha > 0.05 || (cs.backgroundImage && cs.backgroundImage !== 'none')) return true;
      if (e.namespaceURI === 'http://www.w3.org/2000/svg' || ['IMG', 'CANVAS', 'VIDEO', 'IFRAME', 'OBJECT', 'EMBED'].includes(e.tagName)) return true;
    }
    // its own words, if they are drawn right there
    for (const n of t.childNodes) {
      if (n.nodeType !== 3 || !n.nodeValue.trim()) continue;
      const r = document.createRange(); r.selectNodeContents(n);
      for (const q of r.getClientRects()) if (x >= q.left && x <= q.right && y >= q.top && y <= q.bottom) return true;
    }
    return false;
  };
  // The control an element belongs to (not a dialog or a clickable area: those hold things that act for themselves).
  const PRESSED = 'a[href],button,input,select,textarea,summary,label,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=radio],[role=switch]';
  const control = (el) => { for (let e = el; e; e = up(e)) if (e.matches && e.matches(PRESSED)) return e; return null; };
  const opacity = (el) => { let op = 1; for (let e = el; e; e = up(e)) { const o = Number(getComputedStyle(e).opacity); if (!Number.isNaN(o)) op *= o; } return op; };
  const words = arg && arg.words ? norm(arg.words).toLowerCase() : null;
  const vw = innerWidth, vh = innerHeight;
  return els.slice(0, (arg && arg.limit) || 60).map((el) => {
    if (words !== null && !['aria-label', 'title', 'alt', 'placeholder'].some((k) => norm(el.getAttribute(k)).toLowerCase().includes(words))) return null;
    const r = el.getBoundingClientRect();
    // exact: it reads just that ("Share", not "Shared with you"); such a one is meant before one that only holds the words
    const want = norm(arg && (arg.words || arg.text)).toLowerCase();
    const reads = words !== null ? ['aria-label', 'title', 'alt', 'placeholder'].map((k) => norm(el.getAttribute(k)).toLowerCase()) : [norm(el.innerText || el.value).toLowerCase()];
    const self = { self: say(el).words, w: r.width, h: r.height, exact: !!want && reads.includes(want) };
    if (r.width > 0 && r.height > 0 && typeof el.checkVisibility === 'function' && !el.checkVisibility()) return { state: 'folded', ...self };
    if (r.width <= 0 || r.height <= 0 || r.right <= 0 || r.bottom <= 0 || r.left >= vw || r.top >= vh) return { state: 'off', ...self };
    const own = control(el);
    if (opacity(el) < 0.05 && !(own && own !== el && opacity(own) >= 0.05)) return { state: 'unseen', ...self };
    // Places to try: the middle of the box, the middle of its first line (words that wrap), the middle of the part
    // inside the window, and four places around that.
    const L = Math.max(r.left, 0), T = Math.max(r.top, 0), R = Math.min(r.right, vw), B = Math.min(r.bottom, vh);
    const q = el.getClientRects()[0];
    const tries = [[r.left + r.width / 2, r.top + r.height / 2]];
    if (q && q.width > 0 && q.height > 0) tries.push([q.left + q.width / 2, q.top + q.height / 2]);
    tries.push([(L + R) / 2, (T + B) / 2], [L + (R - L) / 4, (T + B) / 2], [L + (R - L) * 3 / 4, (T + B) / 2], [(L + R) / 2, T + (B - T) / 4], [(L + R) / 2, T + (B - T) * 3 / 4]);
    const inside = tries.filter(([x, y]) => x >= 0 && y >= 0 && x < vw && y < vh);
    const at = (x, y) => ({ fx: (x - r.left) / r.width, fy: (y - r.top) / r.height });
    let around = null, cover = null;
    for (const [x, y] of inside) {
      const t = top(x, y);
      if (!t) continue;
      if (holds(el, t)) return { state: 'seen', ...self, ...at(x, y) };            // the element itself, or something in it
      if (holds(t, el) || (own && control(t) === own)) { if (!around) around = [x, y]; continue; }   // what it sits in, or its own control's icon
      if (!cover) cover = { t, x, y };
    }
    if (around) return { state: 'seen', ...self, ...at(around[0], around[1]) };
    if (!cover) return { state: 'off', ...self };
    const c = say(cover.t);
    return { state: paints(cover.t, el, cover.x, cover.y) ? 'behind' : 'through', ...self, cover: c.words, ref: c.ref };
  });
};

// What a finger put at that place touches, in words.
export const sayAt = ({ x, y }) => {
  const up = (n) => (n.parentNode instanceof ShadowRoot ? n.parentNode.host : n.parentElement);
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  let el = document.elementFromPoint(x, y);
  while (el && el.shadowRoot) { const d = el.shadowRoot.elementFromPoint(x, y); if (!d || d === el) break; el = d; }
  if (!el) return null;
  const CONTROL = 'a[href],button,input,select,textarea,summary,label,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=radio],[role=switch],[role=dialog],dialog,[onclick]';
  let c = el;
  for (let e = el; e && e !== document.body && e !== document.documentElement; e = up(e)) if (e.matches && e.matches(CONTROL)) { c = e; break; }
  if (c === document.body || c === document.documentElement) return 'the page itself (nothing that acts is there)';
  const tag = c.tagName.toLowerCase(), type = (c.getAttribute('type') || '').toLowerCase();
  const kind = c.getAttribute('role') || ({ a: 'link', button: 'button', select: 'list', textarea: 'text field', summary: 'button', img: 'picture', label: 'label', dialog: 'dialog', iframe: 'frame' })[tag]
    || (tag === 'input' ? (['button', 'submit', 'reset', 'image'].includes(type) ? 'button' : ['checkbox', 'radio', 'range', 'file', 'color'].includes(type) ? type : 'text field') : null);
  const typed = tag === 'textarea' || tag === 'select' || (tag === 'input' && !['button', 'submit', 'reset'].includes(type));
  const name = norm(c.getAttribute('aria-label') || (typed ? c.getAttribute('placeholder') || (c.labels && c.labels[0] && c.labels[0].innerText) || c.getAttribute('name') : c.innerText || c.value)
    || c.getAttribute('alt') || (c.querySelector && c.querySelector('img[alt]') && c.querySelector('img[alt]').alt) || c.getAttribute('title')).slice(0, 50);
  let ref = null;
  for (let e = c; e; e = up(e)) if (e.getAttribute && e.getAttribute('data-bridge-ref')) { ref = Number(e.getAttribute('data-bridge-ref')); break; }
  return `${kind || `<${tag}>`}${name ? ` "${name}"` : ''}${ref ? ` (element ${ref})` : ''}`;
};

// Words in this state are not acted on: nobody can see them.
export const notShown = (j) => !!j && ['behind', 'unseen', 'folded'].includes(j.state);
// Why words that are on the page are not acted on.
export function refusal(words, j) {
  const w = `"${String(words).slice(0, 60)}"`;
  if (j.state === 'unseen') return `${w} is on the page but cannot be seen (it is fully transparent: the words of a closed menu, or kept for screen readers), so nothing was done. Run observe to see what is on the screen.`;
  if (j.state === 'folded') return `${w} is on the page, but in a part that is folded away, so nothing was done. Open that part first (tap its heading). observe shows what is on the screen.`;
  return `${w} is on the page, but ${j.cover} is in front of it, so a finger cannot reach it: nothing was done. If that is what opens it, tap that${j.ref ? ` (tap ${j.ref})` : ''}; if it is in the way, close it first. observe shows what is on the screen.`;
}

// The line of a result that names what was touched.
export function touchedLine(what, target) {
  if (!what) return null;
  const t = target || {};
  if (t.over && t.over.state === 'through') return `${what}, which lies over ${t.over.of} (they show through it)`;
  if (t.over) return `${what}, which is in front of ${t.over.of} there`;
  if (t.named !== undefined && t.text) return `${what} (no words on the screen read "${String(t.text).slice(0, 40)}"; this carries them as its name)`;
  return what;
}
