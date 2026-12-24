// What a session runs inside a page to describe it: the numbered elements, their numbers drawn on the page, one
// element inspected, and where the page stands. Every mode uses these (a browser on Linux or Windows, and real
// iPhone Safari). Each function is sent into the page whole, so it uses nothing from this file.

export const mapElements = (maxCount) => {
  document.querySelectorAll('[data-bridge-ref]').forEach((e) => e.removeAttribute('data-bridge-ref'));
  const sel = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=radio],[role=switch],[onclick],[tabindex]:not([tabindex="-1"])';
  const vw = innerWidth, vh = innerHeight, out = [];
  let n = 0;
  for (const el of document.querySelectorAll(sel)) {
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4 || r.bottom < 0 || r.top > vh || r.right < 0 || r.left > vw) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) continue;
    const cx = Math.min(Math.max(r.left + r.width / 2, 0), vw - 1), cy = Math.min(Math.max(r.top + r.height / 2, 0), vh - 1);
    const hit = document.elementFromPoint(cx, cy);
    const covered = !!hit && !(el === hit || el.contains(hit) || hit.contains(el));
    const name = (el.getAttribute('aria-label') || el.innerText || el.value || el.placeholder || el.querySelector('img[alt]')?.alt || el.title || '').trim().replace(/\s+/g, ' ').slice(0, 70);
    n += 1;
    el.setAttribute('data-bridge-ref', String(n));
    out.push({
      ref: n, tag: el.tagName.toLowerCase(), role: el.getAttribute('role'), type: el.getAttribute('type'), name,
      href: el.getAttribute('href'), box: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)], covered,
    });
    if (n >= maxCount) break;
  }
  return out;
};

export const drawMarks = (els) => {
  const box = document.createElement('div');
  box.id = '__bridge_marks';
  box.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;margin:0;padding:0;border:0;background:transparent;overflow:visible;pointer-events:none;z-index:2147483647';
  for (const e of els) {
    const [x, y, w, h] = e.box;
    const b = document.createElement('div');
    b.style.cssText = `position:absolute;left:${x}px;top:${y}px;width:${w}px;height:${h}px;outline:2px solid #ff2d55;outline-offset:-1px`;
    const t = document.createElement('div');
    t.textContent = e.ref;
    t.style.cssText = `position:absolute;left:${Math.max(0, x)}px;top:${Math.max(0, y - 14)}px;background:#ff2d55;color:#fff;font:bold 11px/14px sans-serif;padding:0 3px;border-radius:3px`;
    box.append(b, t);
  }
  document.documentElement.appendChild(box);
  // Menus and dialogs opened as modals/popovers live in the browser's top layer, above any z-index.
  // Promoting the overlay to the top layer (shown last) puts the numbers above them too.
  if (typeof box.showPopover === 'function') {
    box.setAttribute('popover', 'manual');
    try { box.showPopover(); } catch {}
  }
};
export const clearMarks = () => { const b = document.getElementById('__bridge_marks'); if (!b) return; try { b.hidePopover?.(); } catch {} b.remove(); };


export const inspectElement = (target) => {
  // Size/tap target come from the interactive element; typography and color from the descendant that
  // renders most of its visible text (links and buttons often wrap the label in a styled span).
  const ownText = (n) => [...n.childNodes].filter((c) => c.nodeType === 3).map((c) => c.textContent).join('').trim().length;
  let el = target, best = ownText(target);
  for (const d of target.querySelectorAll('*')) {
    const r = d.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const n = ownText(d);
    if (n > best) { best = n; el = d; }
  }
  const describe = (n) => n.tagName.toLowerCase() + (n.className && typeof n.className === 'string' && n.className.trim() ? '.' + n.className.trim().split(/\s+/).slice(0, 2).join('.') : '');
  const cs = getComputedStyle(el);
  const parse = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const [r, g, b, a = 1] = m[1].split(',').map((v) => parseFloat(v)); return { r, g, b, a }; };
  const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  let bg = null, overImage = false;
  for (let n = el; n; n = n.parentElement) {
    const s = getComputedStyle(n);
    if (s.backgroundImage && s.backgroundImage !== 'none') { overImage = true; break; }
    const c = parse(s.backgroundColor);
    if (c && c.a > 0.5) { bg = c; break; }
  }
  if (!bg && !overImage) bg = { r: 255, g: 255, b: 255, a: 1 };
  const fg = parse(cs.color);
  const size = parseFloat(cs.fontSize), weight = parseInt(cs.fontWeight, 10) || 400;
  const large = size >= 24 || (size >= 18.66 && weight >= 700);
  let contrast = null;
  if (fg && bg) { const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x); contrast = +((a + 0.05) / (b + 0.05)).toFixed(2); }
  const r = target.getBoundingClientRect();
  return {
    tag: target.tagName.toLowerCase(), text: (target.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 80),
    typographyMeasuredOn: el === target ? 'the element itself' : `inner ${describe(el)}`,
    box: { x: Math.round(r.left), y: Math.round(r.top + scrollY), w: Math.round(r.width), h: Math.round(r.height) },
    font: { family: cs.fontFamily, size: cs.fontSize, weight: cs.fontWeight, lineHeight: cs.lineHeight, letterSpacing: cs.letterSpacing, transform: cs.textTransform },
    color: cs.color,
    background: overImage ? 'over an image or gradient (check visually; contrast not computed)' : `rgb(${bg.r}, ${bg.g}, ${bg.b})`,
    contrast: contrast === null ? null : { ratio: contrast, wcagAA: contrast >= (large ? 3 : 4.5), wcagAAA: contrast >= (large ? 4.5 : 7), largeText: large, note: 'solid backgrounds only; ignores opacity/blend layers' },
    tapTarget: { w: Math.round(r.width), h: Math.round(r.height), meetsWcag22Min24px: r.width >= 24 && r.height >= 24 },
    spacing: { padding: cs.padding, margin: cs.margin, gap: cs.gap },
    shape: { borderRadius: cs.borderRadius, border: cs.border, boxShadow: cs.boxShadow },
  };
};

// clientWidth is the width the page can lay out in; innerWidth also counts a scrollbar that takes up space (as on
// Windows), which is where "100vw is wider than the page" bugs come from.
// What the page itself reports. At a phone's size innerWidth is not the window: for a page that is wider than the
// screen it counts the page's width, so the difference to the page's own width is not a scrollbar (windowOf() below
// puts both right from what the browser was told to be and what is seen of the page).
export const pageState = () => ({ url: location.href, title: document.title, scrollY: Math.round(scrollY), scrollX: Math.round(scrollX), pageHeight: document.documentElement.scrollHeight, pageWidth: document.documentElement.scrollWidth, layoutViewport: [innerWidth, innerHeight], seen: window.visualViewport ? [visualViewport.width, visualViewport.height, visualViewport.scale] : null, clientWidth: document.documentElement.clientWidth, scrollbarWidth: innerWidth - document.documentElement.clientWidth, pixelRatio: devicePixelRatio, forcedColors: matchMedia('(forced-colors: active)').matches, dark: matchMedia('(prefers-color-scheme: dark)').matches, contentType: document.contentType });
