// The layout check (docs/layout.md): what a person sees at a glance on a screen, said in words with every look.
//
//   wider than the screen        the page scrolls sideways, and which elements stick out
//   text cut off                 clipped by its own box or by the box around it; or shortened on purpose ("…")
//   text overlapping text        two pieces of text drawn on top of each other
//   tap targets                  buttons, links and fields smaller than a finger needs (44 px with touch, 24 px without)
//   small text                   under 12 px
//   low contrast                 text against its background, below WCAG AA (4.5:1, or 3:1 for large text)
//   shown smaller                a page with no phone layout, drawn wide and shrunk to fit: every size is then judged
//                                as it is shown, not as the page states it
//   under something              content under the notch, the home bar or the on-screen keyboard, where the
//                                mode that runs the page knows where those are
//
// It looks at what is on the screen now (not the whole page), in one pass in the page, and is shared by live
// sessions and batch runs in every mode. It measures and reports; it does not change the page.

export const LIMITS = { listed: 6, listedWholePage: 8, elements: 6000, text: 48 };
export const DEFAULTS = { touchTarget: 44, pointerTarget: 24, minText: 12 };

// Runs in the page.
export const layoutInPage = ({ touch, minTarget, minText, covered, listed, maxElements, textLength }) => {
  const root = document.documentElement, body = document.body;
  if (!body) return { issues: [], counts: {}, viewport: [innerWidth, innerHeight], notMeasured: {} };
  const vw = root.clientWidth || innerWidth, vh = innerHeight;
  // A page with no phone layout is laid out wide (980 px) and shrunk to fit the screen; a pinch does the opposite.
  // Sizes are judged as they are shown.
  let scale = window.visualViewport && visualViewport.scale > 0 ? visualViewport.scale : touch && screen.width ? Math.min(1, screen.width / innerWidth) : 1;
  if (Math.abs(scale - 1) < 0.03) scale = 1;
  const out = { shrunk: [], 'wider-than-screen': [], 'cut-off': [], shortened: [], overlap: [], 'tap-target': [], 'small-text': [], 'low-contrast': [], covered: [] };
  const notMeasured = { contrastOverPictures: 0, linksInRunningText: 0, frames: 0 };
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const short = (s) => { s = clean(s); return s.length > textLength ? `${s.slice(0, textLength - 1)}…` : s; };
  // Web components keep their content in a tree of their own; a person sees it like any other, so the check
  // looks into those too (the open ones: a closed one cannot be read from outside).
  const up = (n) => n.assignedSlot || n.parentElement || (n.parentNode && n.parentNode.host) || null;
  const holds = (a, b) => { for (let e = b; e; e = up(e)) if (e === a) return true; return false; };
  const within = (n, sel) => { for (let e = n; e; e = up(e)) if (e.matches && e.matches(sel)) return e; return null; };
  const stackAt = (x, y) => {
    const had = new Set(), list = [];
    const add = (tree) => {
      for (const e of tree.elementsFromPoint(x, y)) {
        if (had.has(e) || (tree !== document && e.getRootNode() !== tree)) continue;
        if (e.shadowRoot) add(e.shadowRoot);
        had.add(e); list.push(e);
      }
    };
    add(document);
    return list;
  };
  const own = (n) => n.tagName.toLowerCase() + (n.id ? `#${n.id}` : '') + (typeof n.className === 'string' && n.className.trim() ? `.${n.className.trim().split(/\s+/).slice(0, 2).join('.')}` : '');
  const tag = (n) => { const host = n.getRootNode && n.getRootNode().host; return (host ? `${own(host)} >> ` : '') + own(n); };
  const label = (n) => short(n.getAttribute('aria-label') || (n.tagName === 'INPUT' || n.tagName === 'TEXTAREA' ? n.value || n.placeholder : '') || n.innerText || n.getAttribute('alt') || n.getAttribute('title') || (n.querySelector && n.querySelector('img[alt]') ? `picture: ${n.querySelector('img[alt]').alt}` : '') || '');
  const box = (r) => [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)];
  const entry = (n, r, more) => {
    const e = { element: tag(n), text: label(n), box: box(r), ...more };
    const ref = within(n, '[data-bridge-ref]');
    if (ref) e.ref = Number(ref.getAttribute('data-bridge-ref'));
    // A bar that stays in place while the page scrolls is on every screen; it is one thing, not one per screen.
    for (let a = n; a && a !== root; a = up(a)) { const pos = style(a).position; if (pos === 'fixed' || pos === 'sticky') { e.pinned = true; break; } }
    return e;
  };
  const onScreen = (r) => r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < vh && r.right > 0 && r.left < Math.max(vw, innerWidth);
  const styles = new Map();
  const style = (n) => { let s = styles.get(n); if (!s) { s = getComputedStyle(n); styles.set(n, s); } return s; };
  const shown = (n) => {
    for (let e = n; e && e !== root; e = up(e)) {
      const s = style(e);
      if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) < 0.05) return false;
    }
    return true;
  };
  // Hidden from sight on purpose but left for screen readers: a 1 px box, or clipped to nothing.
  // ...or words pushed far out of a box that clips them, with a picture in their place (an icon's "text-indent: -9999px").
  const tucked = (n, r, s) => r.width <= 2 || r.height <= 2 || /rect\(0(px)?[, ]+0(px)?[, ]+0(px)?[, ]+0(px)?\)|inset\(50%\)|inset\(100%\)/.test(`${s.clip} ${s.clipPath}`)
    || ((s.overflowX === 'hidden' || s.overflowX === 'clip') && Math.abs(parseFloat(s.textIndent) || 0) >= Math.max(r.width, 100));
  const clips = (v) => v === 'hidden' || v === 'clip';
  const scrolls = (v) => v === 'auto' || v === 'scroll';
  const parse = (c) => { const m = String(c).match(/rgba?\(([^)]+)\)/); if (!m) return null; const [r, g, b, a = 1] = m[1].split(/[,/ ]+/).filter(Boolean).map((v) => parseFloat(v)); return { r, g, b, a }; };
  const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const over = (top, under) => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 });
  // The colour behind an element, when it is a plain colour; null when a picture or gradient is behind it.
  const behind = (n) => {
    const layers = [];
    for (let e = n; e; e = up(e)) {
      const s = style(e);
      if (s.backgroundImage && s.backgroundImage !== 'none') return null;
      const c = parse(s.backgroundColor);
      if (c && c.a > 0) { layers.push(c); if (c.a >= 0.99) break; }
    }
    let bg = { r: 255, g: 255, b: 255, a: 1 };
    for (const c of layers.reverse()) bg = over(c, bg);
    return bg;
  };
  const opaque = (n) => { const s = style(n); const c = parse(s.backgroundColor); return (c && c.a > 0.9) || (s.backgroundImage && s.backgroundImage !== 'none'); };

  if (scale < 0.95) out.shrunk.push({ element: 'the whole page', text: '', box: [0, 0, vw, vh], layoutWidth: innerWidth, screenWidth: Math.round(innerWidth * scale), percent: Math.round(scale * 100) });

  // ---- wider than the screen
  const pageWidth = Math.max(root.scrollWidth, body.scrollWidth);
  const sideways = pageWidth > vw + 2 && !clips(style(root).overflowX) && !clips(style(body).overflowX);

  const all = [];
  const gather = (tree) => { for (const n of tree.querySelectorAll('*')) { if (all.length > maxElements) return; all.push(n); if (n.shadowRoot) gather(n.shadowRoot); } };
  gather(body);
  const texts = [];      // elements that hold text of their own and are on the screen
  const sticking = [];
  const range = document.createRange();
  for (let i = 0; i < all.length && i < maxElements; i++) {
    const n = all[i];
    if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|HEAD|META|LINK|BR|OPTION|OPTGROUP)$/.test(n.tagName)) continue;
    const r = n.getBoundingClientRect();
    if (/^(IFRAME|FRAME)$/.test(n.tagName)) { if (r.width > 20 && r.height > 20 && r.bottom > 0 && r.top < vh) notMeasured.frames++; continue; }
    if (sideways && r.width > 0 && r.height > 0 && r.right + scrollX > vw + 2 && r.bottom > 0 && r.top < vh) sticking.push({ n, r });
    if (!onScreen(r)) continue;
    let own = '';
    for (const c of n.childNodes) if (c.nodeType === 3) own += c.textContent;
    own = clean(own);
    const field = (n.tagName === 'INPUT' && !/^(hidden|checkbox|radio|range|color|file|image|submit|button|reset)$/i.test(n.type)) || n.tagName === 'TEXTAREA';
    if (!own && !field) continue;
    if (!shown(n)) continue;
    const s = style(n);
    if (tucked(n, r, s)) continue;
    // Where the letters are, which is tighter than the element's box.
    let ink = r;
    if (own) {
      let l = Infinity, t = Infinity, rr = -Infinity, b = -Infinity;
      for (const c of n.childNodes) {
        if (c.nodeType !== 3 || !clean(c.textContent)) continue;
        range.selectNodeContents(c);
        for (const q of range.getClientRects()) { if (!q.width || !q.height) continue; l = Math.min(l, q.left); t = Math.min(t, q.top); rr = Math.max(rr, q.right); b = Math.max(b, q.bottom); }
      }
      if (l < Infinity) ink = { left: l, top: t, right: rr, bottom: b, width: rr - l, height: b - t };
    }
    texts.push({ n, r, ink, s, own, field });
  }

  if (sideways) {
    // The outermost things that stick out, each once: not also everything inside them (a wide table, not its 40 cells).
    const outside = new Set(sticking.map((x) => x.n));
    const kept = sticking.filter((x) => !outside.has(up(x.n))).sort((a, b) => b.r.right - a.r.right);
    for (const x of kept) out['wider-than-screen'].push(entry(x.n, x.r, { beyond: Math.round(x.r.right + scrollX - vw) }));
    out['wider-than-screen'].pageWidth = pageWidth;
  }

  for (const t of texts) {
    const { n, r, ink, s, own, field } = t;
    // ---- cut off, or shortened on purpose
    const lineClamp = s.webkitLineClamp && s.webkitLineClamp !== 'none';
    const overX = n.scrollWidth - n.clientWidth, overY = n.scrollHeight - n.clientHeight;
    if (field) {
      if (n.value && overX > 2 && document.activeElement !== n) out['cut-off'].push(entry(n, r, { by: 'its field', hidden: `${Math.round(overX)} px of what is typed in it` }));
    } else if (clips(s.overflowX) && overX > 2 && n.clientWidth > 0) {
      if (s.textOverflow === 'ellipsis') out.shortened.push(entry(n, r, { how: 'ends in "…"', full: short(n.textContent) }));
      else out['cut-off'].push(entry(n, r, { by: 'its own box', hidden: `${Math.round(overX)} px on the right` }));
    } else if (clips(s.overflowY) && overY > 3 && n.clientHeight > 0) {
      if (lineClamp) out.shortened.push(entry(n, r, { how: `kept to ${s.webkitLineClamp} lines`, full: short(n.textContent) }));
      else out['cut-off'].push(entry(n, r, { by: 'its own box', hidden: `${Math.round(overY)} px at the bottom` }));
    } else if (own) {
      for (let p = up(n), d = 0; p && p !== body && d < 5; p = up(p), d++) {
        const ps = style(p);
        const cx = clips(ps.overflowX), cy = clips(ps.overflowY);
        if (scrolls(ps.overflowX) || scrolls(ps.overflowY)) break;   // a strip or panel that scrolls: the rest is reached by scrolling
        if (!cx && !cy) continue;
        const pr = p.getBoundingClientRect();
        const right = cx ? ink.right - pr.right : 0, bottom = cy ? ink.bottom - pr.bottom : 0, left = cx ? pr.left - ink.left : 0, top = cy ? pr.top - ink.top : 0;
        const most = Math.max(right, bottom, left, top);
        // Partly inside: wholly outside is something else (a slide waiting its turn, a closed drawer).
        const inside = ink.right > pr.left + 2 && ink.left < pr.right - 2 && ink.bottom > pr.top + 2 && ink.top < pr.bottom - 2;
        if (most > 3 && inside) { out['cut-off'].push(entry(n, r, { by: `the box around it (${tag(p)})`, hidden: `${Math.round(most)} px ${most === right ? 'on the right' : most === bottom ? 'at the bottom' : most === left ? 'on the left' : 'at the top'}` })); break; }
        if (!inside) break;
      }
    }
    if (!own) continue;
    const size = parseFloat(s.fontSize);
    // ---- small text
    if (size > 0 && size * scale < minText - 0.01) out['small-text'].push(entry(n, r, { size: +size.toFixed(1), ...(scale !== 1 ? { shown: +(size * scale).toFixed(1) } : {}) }));
    // ---- low contrast
    if (!within(n, '[disabled],[aria-disabled="true"]')) {
      const fg = parse(s.color), bg = behind(n);
      if (!bg) notMeasured.contrastOverPictures++;
      else if (fg && fg.a > 0) {
        const ink2 = fg.a < 1 ? over(fg, bg) : fg;
        const [a, b] = [lum(ink2), lum(bg)].sort((x, y) => y - x);
        const ratio = (a + 0.05) / (b + 0.05);
        const large = size >= 24 || (size >= 18.66 && (parseInt(s.fontWeight, 10) || 400) >= 700);
        if (ratio < (large ? 3 : 4.5) - 0.005) out['low-contrast'].push(entry(n, r, { ratio: +ratio.toFixed(2), needs: large ? 3 : 4.5, colours: `${s.color} on rgb(${Math.round(bg.r)}, ${Math.round(bg.g)}, ${Math.round(bg.b)})` }));
      }
    }
  }

  // ---- text on top of text
  const letters = texts.filter((t) => t.own && t.ink.width >= 4 && t.ink.height >= 4);
  const pairs = new Set();
  for (let i = 0; i < letters.length && out.overlap.length < 40; i++) {
    for (let j = i + 1; j < letters.length; j++) {
      const a = letters[i], b = letters[j];
      const w = Math.min(a.ink.right, b.ink.right) - Math.max(a.ink.left, b.ink.left), h = Math.min(a.ink.bottom, b.ink.bottom) - Math.max(a.ink.top, b.ink.top);
      if (w < 4 || h < 4) continue;
      if (holds(a.n, b.n) || holds(b.n, a.n)) continue;
      const smaller = Math.min(a.ink.width * a.ink.height, b.ink.width * b.ink.height);
      if (w * h < 0.25 * smaller) continue;
      // Which is drawn on top there, and is the other one covered by it (a dialog over the page) or showing through?
      const px = Math.max(a.ink.left, b.ink.left) + w / 2, py = Math.max(a.ink.top, b.ink.top) + h / 2;
      if (px < 0 || py < 0 || px >= innerWidth || py >= vh) continue;
      const stack = stackAt(px, py);
      const ia = stack.findIndex((e) => holds(a.n, e)), ib = stack.findIndex((e) => holds(b.n, e));
      if (ia < 0 || ib < 0) continue;   // one of them is not drawn there (clipped away, or pointer-events off)
      const [top, under] = ia < ib ? [a, b] : [b, a];
      // Something solid drawn above both (a dialog over the page): neither is seen there.
      let covered = stack.slice(0, Math.min(ia, ib)).some((e) => opaque(e));
      for (let e = top.n; e && !holds(e, under.n); e = up(e)) if (opaque(e)) { covered = true; break; }
      if (covered) continue;
      const key = `${letters.indexOf(top)}|${letters.indexOf(under)}`;
      if (pairs.has(key)) continue;
      pairs.add(key);
      out.overlap.push(entry(top.n, top.r, { with: { element: tag(under.n), text: label(under.n), box: box(under.r) }, area: [Math.round(w), Math.round(h)] }));
    }
  }

  // ---- tap targets
  const controls = all.filter((n) => n.matches('a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=radio],[role=switch],[onclick]'));
  const seen = new Set();
  for (const n of controls) {
    if (seen.has(n) || n.disabled || n.getAttribute('aria-disabled') === 'true') continue;
    let r = n.getBoundingClientRect();
    if (!onScreen(r) || !shown(n)) continue;
    const s = style(n);
    // A control drawn by its label (a styled checkbox, a file button): the label is what is tapped.
    const lab = (n.labels && n.labels[0]) || within(n, 'label');
    if (lab && lab !== n) { const lr = lab.getBoundingClientRect(); if (lr.width * lr.height > r.width * r.height) r = lr; }
    if (tucked(n, r, s)) continue;
    // A control inside another control (an icon in a button) is tapped as the outer one.
    const outer = up(n) && within(up(n), 'a[href],button,[role=button],[role=link]');
    if (outer) continue;
    if (r.width * scale >= minTarget - 0.5 && r.height * scale >= minTarget - 0.5) continue;
    // With a mouse, the browser's own fields and menus are as small as the system draws them; only on a touch
    // screen is that a fault of the page.
    if (!touch && /^(INPUT|SELECT|TEXTAREA)$/.test(n.tagName)) continue;
    // A link in a sentence is as tall as the line it is in; that is how text works, and it is counted apart.
    if (n.tagName === 'A' && s.display.startsWith('inline') && n.parentElement) {
      let around = '';
      for (const c of n.parentElement.childNodes) if (c.nodeType === 3) around += c.textContent;
      if (clean(around).length > 12) { notMeasured.linksInRunningText++; continue; }
    }
    seen.add(n);
    out['tap-target'].push(entry(n, r, { size: [Math.round(r.width), Math.round(r.height)], needs: minTarget, ...(scale !== 1 ? { shown: [Math.round(r.width * scale), Math.round(r.height * scale)] } : {}) }));
  }

  // ---- under the notch, the home bar or the keyboard (only where the mode says where they are)
  for (const c of covered || []) {
    const [cx, cy, cw, ch] = c.box;
    const hit = (r) => Math.min(r.right, cx + cw) - Math.max(r.left, cx) >= 4 && Math.min(r.bottom, cy + ch) - Math.max(r.top, cy) >= 4;
    const done = new Set();
    // Something that goes away again (a keyboard) only matters for what cannot be moved out from under it: things
    // fixed to the window. What scrolls with the page is counted, not listed.
    const stuck = (n) => { for (let e = n; e && e.nodeType === 1; e = e.parentElement) { const p = getComputedStyle(e).position; if (p === 'fixed' || (p === 'sticky' && e !== n)) return true; if (p === 'sticky') { const b = parseFloat(getComputedStyle(e).bottom); if (!Number.isNaN(b)) return true; } } return false; };
    // Only what a person would see there without it: something that a sheet over the page already hides (a search
    // that covers the article) is not "under the keyboard". Looked up where the two overlap.
    const seen = (n, r) => {
      const x = (Math.max(r.left, cx) + Math.min(r.right, cx + cw)) / 2, y = (Math.max(r.top, cy) + Math.min(r.bottom, cy + ch)) / 2;
      if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return true;
      const stack = stackAt(x, y);
      const at = stack.findIndex((e) => holds(n, e));
      if (at >= 0) return !stack.slice(0, at).some((e) => !holds(e, n) && opaque(e));
      // Not found there. A page behind an open dialog is often switched off as a whole (inert), and so is not found
      // by place at all: then whatever solid thing is found there lies over it. Otherwise (pointer-events off) it
      // is not ruled out.
      let off = !!(n.closest && n.closest('[inert]'));
      if (!off) { try { off = [...document.querySelectorAll('dialog:modal')].some((d) => !holds(d, n)); } catch { /* no :modal here */ } }
      return !(off && stack.some((e) => !holds(e, n) && opaque(e)));
    };
    const keep = (n) => { if (!c.stuckOnly || stuck(n)) return true; notMeasured.scrollsFromUnder = (notMeasured.scrollsFromUnder || 0) + 1; return false; };
    for (const n of controls) { const r = n.getBoundingClientRect(); if (onScreen(r) && hit(r) && shown(n) && seen(n, r)) { done.add(n); if (keep(n)) out.covered.push(entry(n, r, { under: c.name, what: 'control', ...(c.stuckOnly ? { stuck: true } : {}) })); } }
    for (const t of letters) if (hit(t.ink) && ![...done].some((d) => holds(d, t.n)) && (!c.stuckOnly || stuck(t.n)) && seen(t.n, t.ink)) out.covered.push(entry(t.n, t.r, { under: c.name, what: 'text', ...(c.stuckOnly ? { stuck: true } : {}) }));
  }

  const counts = {}, issues = [];
  for (const [kind, list] of Object.entries(out)) {
    if (!list.length) continue;
    counts[kind] = list.length;
    // Worst first where there is a measure, then top to bottom.
    if (kind === 'low-contrast') list.sort((a, b) => a.ratio - b.ratio);
    else if (kind === 'small-text') list.sort((a, b) => a.size - b.size);
    else if (kind === 'shrunk') list.length = 1;
    else if (kind === 'tap-target') list.sort((a, b) => Math.min(...a.size) - Math.min(...b.size));
    else if (kind !== 'wider-than-screen') list.sort((a, b) => a.box[1] - b.box[1] || a.box[0] - b.box[0]);
    for (const e of list.slice(0, listed)) issues.push({ kind, ...e });
  }
  return { issues, counts, scale, viewport: [vw, vh], pageWidth: sideways ? pageWidth : undefined, notMeasured, touch: !!touch, minTarget, minText, elements: Math.min(all.length, maxElements), tooMany: all.length > maxElements };
};

const NAMES = {
  shrunk: ['page with no phone layout, shown shrunk', 'pages with no phone layout, shown shrunk'],
  'wider-than-screen': ['thing wider than the screen', 'things wider than the screen'],
  'cut-off': ['text cut off', 'texts cut off'],
  shortened: ['text shortened on purpose', 'texts shortened on purpose'],
  overlap: ['text on top of another', 'texts on top of another'],
  'tap-target': ['tap target under NN px', 'tap targets under NN px'],
  'small-text': ['text under NN px', 'texts under NN px'],
  'low-contrast': ['text with low contrast', 'texts with low contrast'],
  covered: ['thing under the notch, home bar or keyboard', 'things under the notch, home bar or keyboard'],
};
const sayCounts = (counts, target, minText, issues) => Object.entries(counts).map(([k, n]) => (k === 'shrunk'
  ? `no phone layout (the page is shown at ${(issues.find((e) => e.kind === 'shrunk') || {}).percent}% of its size)`
  : `${n} ${NAMES[k][n === 1 ? 0 : 1].replace('NN', k === 'tap-target' ? target : minText)}`));
const who = (e) => `${e.text ? `"${e.text}" ` : ''}(${e.element}${e.ref ? `, number ${e.ref}` : ''})`;

// One issue in words.
export function inWords(e) {
  const at = `at ${e.box[0]},${e.box[1]}, ${e.box[2]}x${e.box[3]} px`;
  switch (e.kind) {
    case 'shrunk': return `no phone layout: the page is laid out ${e.layoutWidth} px wide and shown at ${e.percent}% to fit a ${e.screenWidth} px screen, so everything is that much smaller than the page states (a person has to pinch to read it)`;
    case 'wider-than-screen': return `wider than the screen: ${who(e)} reaches ${e.beyond} px past the right edge (${at})`;
    case 'cut-off': return `cut off: ${who(e)} is clipped by ${e.by}, ${e.hidden} not shown (${at})`;
    case 'shortened': return `shortened on purpose: ${who(e)} ${e.how}${e.full && e.full !== e.text ? `; in full: "${e.full}"` : ''} (${at})`;
    case 'overlap': return `overlapping: ${who(e)} is drawn over "${e.with.text}" (${e.with.element}), ${e.area[0]}x${e.area[1]} px of it (${at})`;
    case 'tap-target': return `tap target ${e.shown ? `${e.shown[0]}x${e.shown[1]} px as shown (${e.size[0]}x${e.size[1]} in the page)` : `${e.size[0]}x${e.size[1]} px`}, under ${e.needs}: ${who(e)} (${at})`;
    case 'small-text': return `small text, ${e.shown ? `${e.shown} px as shown (${e.size} px in the page)` : `${e.size} px`}: ${who(e)} (${at})`;
    case 'low-contrast': return `low contrast ${e.ratio}:1 (needs ${e.needs}:1): ${who(e)}, ${e.colours} (${at})`;
    case 'covered': return `under ${e.under}: ${e.what} ${who(e)} (${at})${e.stuck ? '; it is fixed to the window, so scrolling the page does not bring it out: on a phone it stays hidden until the person closes the keyboard or drags the view to its lower edge' : ''}`;
    default: return `${e.kind}: ${who(e)}`;
  }
}

// The check on one page, as a result carries it.
//   covered: [{ name: 'the on-screen keyboard', box: [x, y, w, h] }] in the page's own pixels, from the mode
//   knows:   what this mode can say about the notch, the home bar and the keyboard (a sentence), when it has none
export async function checkLayout(page, { touch = false, covered = [], knows = null, minTarget, minText = DEFAULTS.minText, listed = LIMITS.listed, byKind = false } = {}) {
  const target = minTarget || (touch ? DEFAULTS.touchTarget : DEFAULTS.pointerTarget);
  const t0 = Date.now();
  const r = await page.evaluate(layoutInPage, { touch, minTarget: target, minText, covered, listed, maxElements: LIMITS.elements, textLength: LIMITS.text });
  const said = sayCounts(r.counts, target, minText, r.issues);
  const total = Object.values(r.counts).reduce((a, b) => a + b, 0);
  const out = {
    line: total ? said.join(', ') : 'nothing found on this screen (cut-off or overlapping text, wider than the screen, tap targets, small text, contrast)',
    found: total, counts: r.counts, issues: r.issues.map((e) => ({ ...e, words: inWords(e) })),
    checked: `what is on the screen now (${r.viewport[0]}x${r.viewport[1]} px), not the rest of the page; tap targets against ${target} px (${touch ? 'a touch screen' : 'a mouse: 24 px is the WCAG minimum, 44 px applies to touch screens'})`,
    ms: Date.now() - t0,
  };
  if (r.pageWidth) out.pageWidth = r.pageWidth;
  if (byKind) out.byKind = Object.fromEntries(Object.keys(r.counts).map((k, i) => [k, said[i]]));   // each count in words, for comparing devices
  if (r.scale !== 1) { out.shownAt = r.scale; out.checked += `; places and boxes are in the page's own pixels, shown at ${Math.round(r.scale * 100)}%`; }
  const notes = [];
  if (r.notMeasured.contrastOverPictures) notes.push(`contrast of ${r.notMeasured.contrastOverPictures} text${r.notMeasured.contrastOverPictures === 1 ? '' : 's'} over a picture or gradient is not measured (look at the picture)`);
  if (r.notMeasured.linksInRunningText) notes.push(`${r.notMeasured.linksInRunningText} link${r.notMeasured.linksInRunningText === 1 ? '' : 's'} inside sentences ${r.notMeasured.linksInRunningText === 1 ? 'is' : 'are'} as small as the text and not listed`);
  if (r.notMeasured.scrollsFromUnder) notes.push(`${r.notMeasured.scrollsFromUnder} more control${r.notMeasured.scrollsFromUnder === 1 ? ' is' : 's are'} under ${covered.map((c) => c.name).join(' and ')} now and come${r.notMeasured.scrollsFromUnder === 1 ? 's' : ''} out when the page is scrolled`);
  if (!covered.length) notes.push(knows || 'nothing is checked against a notch, home bar or on-screen keyboard: this mode draws none');
  if (r.notMeasured.frames) notes.push(`${r.notMeasured.frames} embedded frame${r.notMeasured.frames === 1 ? '' : 's'} (a page inside the page) ${r.notMeasured.frames === 1 ? 'was' : 'were'} not looked into`);
  if (r.tooMany) notes.push(`the page has more than ${LIMITS.elements} elements; the first ${LIMITS.elements} were looked at`);
  for (const [k, n] of Object.entries(r.counts)) if (n > listed) notes.push(`${n - listed} more of "${NAMES[k][1].replace('NN', k === 'tap-target' ? target : minText)}" are not listed`);
  if (notes.length) out.notes = notes;
  return out;
}

// Whether two looks found the same things (so a step can say "as before" instead of repeating them).
export const sameFindings = (a, b) => !!a && !!b && JSON.stringify(a.issues.map((e) => [e.kind, e.element, e.text, e.box])) === JSON.stringify(b.issues.map((e) => [e.kind, e.element, e.text, e.box])) && JSON.stringify(a.counts) === JSON.stringify(b.counts);

// The whole page, one screenful after another (a batch run has no "now": a person would scroll). Each thing is
// listed once, where it was first seen, with its place counted from the top of the page.
//   each(i, y, of): called for every screen once it is scrolled to, before it is checked (a tour takes its picture there)
export async function checkLayoutWholePage(page, opts = {}, { screens = 12, each = null, settleMs = 0 } = {}) {
  const start = await page.evaluate(() => ({ y: scrollY, h: innerHeight, total: document.documentElement.scrollHeight }));
  const steps = Math.min(Math.max(Math.ceil(start.total / Math.max(start.h, 1)), 1), screens);
  const PER_SCREEN = 150;
  const seen = new Map(), notes = new Set();
  let first = null, ms = 0, done = 0, atLeast = false;
  for (let i = 0; i < steps; i++) {
    const y = await page.evaluate((to) => { scrollTo({ top: to, behavior: 'instant' }); return scrollY; }, i * start.h);
    if (i && y < i * start.h - start.h + 1) break;   // the page ended sooner than its height said
    if (settleMs) await new Promise((ok) => setTimeout(ok, settleMs));
    if (each) await each(i, y, steps);
    const r = await checkLayout(page, { ...opts, listed: PER_SCREEN });
    first = first || r; ms += r.ms; done++;
    if (Object.values(r.counts).some((n) => n > PER_SCREEN)) atLeast = true;
    for (const e of r.issues) {
      // The same thing seen again on the next screen (the last screen overlaps the one before; a pinned bar is on all).
      const key = e.pinned || e.kind === 'shrunk' ? `${e.kind}|${e.element}|${e.text}|${e.box[0]}|pinned` : `${e.kind}|${e.element}|${e.text}|${e.box[0]}|${e.box[1] + y}`;
      if (seen.has(key)) continue;
      const placed = { ...e, box: [e.box[0], e.box[1] + y, e.box[2], e.box[3]], screen: i + 1 };
      seen.set(key, { ...placed, words: inWords(placed).replace(/\(at (\d+),(\d+),/, e.pinned ? '(stays in place while scrolling; at $1,$2,' : '(at $1,$2 from the top of the page,') });
    }
    for (const n of r.notes || []) if (!/more of "/.test(n)) notes.add(n.replace(/^contrast of \d+ texts?/, 'contrast of some text').replace(/^\d+ links? inside sentences (is|are)/, 'links inside sentences are').replace(/^\d+ embedded frames? \(a page inside the page\) (was|were)/, 'embedded frames (a page inside the page) were'));
  }
  await page.evaluate((to) => scrollTo({ top: to, behavior: 'instant' }), start.y);
  const target = opts.minTarget || (opts.touch ? DEFAULTS.touchTarget : DEFAULTS.pointerTarget), minText = opts.minText || DEFAULTS.minText;
  const byKind = {}, counts = {}, issues = [];
  for (const e of seen.values()) (byKind[e.kind] = byKind[e.kind] || []).push(e);
  const worst = { 'low-contrast': (e) => e.ratio, 'small-text': (e) => e.shown ?? e.size, 'tap-target': (e) => Math.min(...(e.shown || e.size)) };
  for (const [kind, list] of Object.entries(byKind)) {
    counts[kind] = list.length;
    if (worst[kind]) list.sort((a, b) => worst[kind](a) - worst[kind](b) || a.box[1] - b.box[1]);
    issues.push(...list.slice(0, LIMITS.listedWholePage));
    if (list.length > LIMITS.listedWholePage) notes.add(`${list.length - LIMITS.listedWholePage} more of "${NAMES[kind][1].replace('NN', kind === 'tap-target' ? target : minText)}" are not listed (the worst are)`);
  }
  const said = sayCounts(counts, target, minText, issues);
  if (done * start.h < start.total - 2) notes.add(`the first ${done} screens of the page were looked at, not what is below them`);
  if (atLeast) notes.add('one screen held more than 150 of a kind; the numbers are then "at least"');
  return {
    line: seen.size ? said.join(', ') : first.line.replace('on this screen', `on ${done === 1 ? 'the page' : `the page's ${done} screens`}`),
    found: seen.size, counts, issues, screens: done, pageHeight: start.total, screenHeight: start.h, allOfIt: done * start.h >= start.total - 2,
    checked: first.checked.replace(/^what is on the screen now \(([^)]+)\), not the rest of the page/, `the page, one screen ($1) after another`), ms, notes: [...notes],
  };
}
