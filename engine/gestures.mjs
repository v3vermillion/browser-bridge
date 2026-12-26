// What a finger does on a phone beyond tap and swipe (docs/gestures.md):
//
//   longpress TARGET          hold a finger on something: the context menu, a selection, the page's own long-press
//   pinch out|in [TARGET]     two fingers: the browser's zoom, or the page's own (a map), and what forbids it
//   pull                      pull the page down from its top: the browser's refresh, the page's own, or both
//   drag FROM to TO           a finger put down, moved and lifted (sliders, sortable lists, carousels)
//   back                      what back does here: closes the keyboard, closes a dialog, changes the view, loads
//                             the page before, or leaves the site. Said in words, with what was open before.
//   edgeswipe                 the iPhone's swipe from the left edge (it is "back")
//
// The fingers are real touch events from Chromium. What a PHONE'S SYSTEM does in answer is not in these browsers:
// they draw no context menu, have no pull-to-refresh and no back button. So each step sends the real touches,
// watches what the page does with them, then does what the phone's browser would do next where that is a fact
// about the page (zoom it, reload it, close the dialog, go back), and says in words what would be on the screen
// that cannot be drawn. Every such stand-in is named as one in the result.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const touch = (cdp, type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
const isAndroid = (family) => /android/i.test(family || '');
const isApple = (family) => /iphone|ipad/i.test(family || '');
const short = (text, n = 50) => { const t = String(text || '').trim().replace(/\s+/g, ' '); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const where = (url) => { try { const u = new URL(url); return `${u.pathname}${u.search}${u.hash}` || '/'; } catch { return String(url || ''); } };

// ---------------------------------------------------------------------------- in the page
// Watch what the page does with the touches: an event's "defaultPrevented" can still be read after it was handled.
function watchInPage() {
  const w = { moves: [], offs: [] };
  const f = (e) => { if (w.moves.length < 300) w.moves.push(e); };
  addEventListener('touchmove', f, { capture: true, passive: true });
  w.offs.push(() => removeEventListener('touchmove', f, { capture: true }));
  window.__bridge_gesture = w;
}
function readWatchInPage() {
  const w = window.__bridge_gesture;
  if (!w) return { moves: 0, taken: 0, fingers: 0 };
  for (const off of w.offs) off();
  delete window.__bridge_gesture;
  return { moves: w.moves.length, taken: w.moves.filter((e) => e.defaultPrevented).length, fingers: Math.max(0, ...w.moves.map((e) => e.touches.length)) };
}

function atPointInPage({ x, y }) {
  const el = document.elementFromPoint(x, y);
  if (!el) return null;
  const say = (n) => (n.getAttribute('aria-label') || n.alt || n.innerText || n.value || n.title || '').trim().replace(/\s+/g, ' ').slice(0, 60);
  const tag = (n) => `<${n.tagName.toLowerCase()}${n.id ? ` id="${n.id}"` : ''}>`;
  const link = el.closest('a[href]'), picture = el.closest('img, picture, svg, canvas, video');
  const control = el.closest('button, input, select, textarea, [role=button], summary');
  let words = false;
  try {
    const r = document.caretRangeFromPoint(x, y);
    if (r && r.startContainer.nodeType === 3 && r.startContainer.textContent.trim()) {
      const all = document.createRange();
      all.selectNodeContents(r.startContainer);
      words = [...all.getClientRects()].some((b) => x >= b.left - 2 && x <= b.right + 2 && y >= b.top - 2 && y <= b.bottom + 2);
    }
  } catch {}
  // touch-action: what the browser may do with fingers here is the least that the element and its ancestors allow.
  let pinch = true, pinchWhy = null;
  for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
    const ta = getComputedStyle(n).touchAction;
    if (ta && ta !== 'auto' && ta !== 'manipulation' && !/pinch-zoom/.test(ta)) { pinch = false; pinchWhy = `${tag(n)} has touch-action: ${ta}`; break; }
  }
  const cs = getComputedStyle(el);
  return {
    kind: link ? 'link' : picture ? 'picture' : control ? 'control' : words ? 'words' : 'nothing in particular',
    label: say(link || picture || control || el), tag: tag(el), userSelect: cs.userSelect || cs.webkitUserSelect || 'auto', pinch, pinchWhy,
  };
}

function viewInPage() {
  const v = window.visualViewport;
  const meta = [...document.querySelectorAll('meta[name=viewport]')].pop();
  const content = meta ? meta.getAttribute('content') || '' : null;
  const get = (k) => { const m = new RegExp(`${k}\\s*=\\s*([^,;\\s]+)`, 'i').exec(content || ''); return m ? m[1].toLowerCase() : null; };
  const us = get('user-scalable'), max = Number(get('maximum-scale')), initial = Number(get('initial-scale')) || 1;
  const locked = us === 'no' || us === '0' ? `user-scalable=${us}` : max && max <= Math.max(initial, 1) ? `maximum-scale=${max}` : null;
  const ob = (n) => (n ? getComputedStyle(n).overscrollBehaviorY : 'auto');
  return {
    scale: v ? Math.round(v.scale * 100) / 100 : 1, left: v ? Math.round(v.offsetLeft) : 0, top: v ? Math.round(v.offsetTop) : 0,
    width: innerWidth, height: innerHeight, scrollY: Math.round(scrollY), viewport: content, locked,
    overscroll: { html: ob(document.documentElement), body: ob(document.body) },
    standalone: matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches,
  };
}

// A phone that lets people zoom a page whose viewport forbids it (Safari on an iPhone): the limits are lifted.
function liftZoomLimitsInPage() {
  const meta = [...document.querySelectorAll('meta[name=viewport]')].pop();
  if (!meta) return false;
  const parts = (meta.getAttribute('content') || '').split(',').map((p) => p.trim()).filter((p) => p && !/^(user-scalable|maximum-scale)\s*=/i.test(p));
  meta.setAttribute('content', [...parts, 'user-scalable=yes', 'maximum-scale=10'].join(', '));
  return true;
}

// What is open over the page: dialogs, popovers, and what looks like a sheet or overlay. The topmost comes last.
export function openThingsInPage() {
  const seen = (el) => {
    if (!el || (el.id || '').startsWith('__bridge_')) return null;
    const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
    return r.width > 1 && r.height > 1 && cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0.05 ? r : null;
  };
  const label = (el) => {
    const by = el.getAttribute('aria-labelledby');
    const t = el.getAttribute('aria-label') || (by && (document.getElementById(by.split(/\s+/)[0]) || {}).innerText) || (el.querySelector('h1, h2, h3, h4, [role=heading]') || {}).innerText || el.innerText || '';
    return t.trim().replace(/\s+/g, ' ').slice(0, 50);
  };
  const out = [], els = [];
  const add = (el, kind) => { if (els.some((e) => e === el || e.contains(el)) || !seen(el)) return; els.push(el); out.push({ kind, label: label(el) }); };
  for (const d of document.querySelectorAll('dialog[open]')) add(d, d.matches(':modal') ? 'the modal dialog' : 'the dialog');
  for (const p of document.querySelectorAll('[popover]')) { try { if (p.matches(':popover-open')) add(p, 'the popover'); } catch {} }
  for (const d of document.querySelectorAll('[role=dialog], [role=alertdialog], [aria-modal=true]')) add(d, 'the dialog');
  const area = innerWidth * innerHeight;
  for (const d of document.querySelectorAll('[class*=modal i], [class*=sheet i], [class*=drawer i], [class*=offcanvas i], [class*=lightbox i], [class*=overlay i]')) {
    const r = seen(d);
    if (!r || getComputedStyle(d).position !== 'fixed') continue;
    const w = Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0)), h = Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0));
    if (w * h >= area * 0.2) add(d, 'what looks like an open sheet or overlay');
  }
  return out;
}

export const sameThings = (a, b) => a.kind === b.kind && a.label === b.label;

// Android's back button asks the topmost thing that can be closed to close: full screen, a popover, a modal dialog.
function closeTopInPage() {
  const label = (el) => ((el.getAttribute('aria-label') || (el.querySelector('h1, h2, h3, h4, [role=heading]') || {}).innerText || el.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 50));
  if (document.fullscreenElement) { document.exitFullscreen().catch(() => {}); return { kind: 'full screen', label: '' }; }
  const pops = [...document.querySelectorAll('[popover]')].filter((p) => { try { return p.matches(':popover-open') && !(p.id || '').startsWith('__bridge_') && ['', 'auto'].includes((p.getAttribute('popover') || '').toLowerCase()); } catch { return false; } });
  if (pops.length) { const p = pops[pops.length - 1]; const l = label(p); p.hidePopover(); return { kind: 'the popover', label: l }; }
  const modals = [...document.querySelectorAll('dialog[open]')].filter((d) => d.matches(':modal'));
  if (modals.length) {
    const d = modals[modals.length - 1], l = label(d);
    if (!d.dispatchEvent(new Event('cancel', { cancelable: true }))) return { kind: 'the modal dialog', label: l, refused: true };
    d.close();
    return { kind: 'the modal dialog', label: l };
  }
  return null;
}

// ---------------------------------------------------------------------------- the steps
const needTouch = (env, what) => {
  if (!env.touch) throw new Error(`${what} is something a finger does, and this session's device has no touch screen. Start the session with a phone or tablet device (--device mobile, android, tablet).`);
  if (!env.cdp) throw new Error(`${what} needs real touch events, which only Chromium sends here. Start the session with Chromium for it.`);
};

// How many places on the way from this point up to the window listen for an event of this type.
async function listensFor(env, p, type) {
  try {
    const group = 'bridge-gesture';
    const { result } = await env.cdp.send('Runtime.evaluate', { expression: `(() => { const out = []; for (let n = document.elementFromPoint(${Number(p.x)}, ${Number(p.y)}); n; n = n.parentNode) out.push(n); out.push(window); return out; })()`, objectGroup: group });
    const { result: props } = await env.cdp.send('Runtime.getProperties', { objectId: result.objectId, ownProperties: true });
    let n = 0;
    for (const prop of props) {
      if (!/^\d+$/.test(prop.name) || !prop.value || !prop.value.objectId) continue;
      const { listeners } = await env.cdp.send('DOMDebugger.getEventListeners', { objectId: prop.value.objectId });
      // (the driver that works this browser keeps a listener of its own on the window: not the page's)
      n += listeners.filter((l) => l.type === type && !/_hitTargetInterceptor/.test((l.handler && l.handler.description) || '')).length;
    }
    await env.cdp.send('Runtime.releaseObjectGroup', { objectGroup: group }).catch(() => {});
    return n;
  } catch { return null; }
}

export async function longPress(env, p, { holdMs = 700 } = {}) {
  needTouch(env, 'A long press');
  const { page, cdp, family } = env;
  const hold = Math.min(Math.max(Number(holdMs) || 700, 400), 5000);
  const at = await page.evaluate(atPointInPage, p);
  if (!at) throw new Error('Nothing is at that point.');
  const listeners = await listensFor(env, p, 'contextmenu');
  const android = isAndroid(family);
  await touch(cdp, 'touchStart', [p]);
  await sleep(hold);
  // Android sends the page a "contextmenu" event; an iPhone sends none.
  const menu = android ? await page.evaluate(({ x, y }) => {
    const el = document.elementFromPoint(x, y) || document.body;
    return el.dispatchEvent(new PointerEvent('contextmenu', { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, pointerType: 'touch', pointerId: 1 }));
  }, p).then((left) => (left ? 'left to the browser' : 'taken by the page')) : null;
  const selectable = at.kind === 'words' && at.userSelect !== 'none';
  // Does the phone's system take the touch over (its menu, its preview, its selection)? Then the page is told the
  // touch was cancelled. Otherwise the finger lifts, and a long hold is not a click.
  const system = android ? menu === 'left to the browser' && at.kind !== 'nothing in particular' && (at.kind !== 'control') : (at.kind === 'link' || at.kind === 'picture' || selectable);
  if (system) await touch(cdp, 'touchCancel', []);
  else {
    await page.evaluate(() => { const f = (e) => { e.stopImmediatePropagation(); e.preventDefault(); }; addEventListener('click', f, { capture: true, once: true }); setTimeout(() => removeEventListener('click', f, { capture: true }), 400); });
    await touch(cdp, 'touchEnd', []);
  }
  let selected = '';
  if (selectable && system) {
    selected = await page.evaluate(({ x, y }) => {
      const r = document.caretRangeFromPoint(x, y);
      if (!r || r.startContainer.nodeType !== 3) return '';
      const s = getSelection();
      s.removeAllRanges(); s.addRange(r);
      try { s.modify('move', 'backward', 'word'); s.modify('extend', 'forward', 'word'); } catch {}
      return String(s).trim();
    }, p).catch(() => '');
  }
  const phone = android ? 'Chrome on Android' : 'Safari on an iPhone';
  let shows;
  if (android && menu === 'taken by the page') shows = 'nothing of the browser\'s: the page took the long press for itself (it cancels the context menu)';
  else if (at.kind === 'link') shows = android ? 'Chrome\'s menu for the link (open in new tab, copy link address, share…)' : 'Safari\'s preview of the link with its menu (Open, Open in New Tab, Copy Link, Share…)';
  else if (at.kind === 'picture') shows = android ? 'Chrome\'s menu for the picture (open, save, share…), if it is an image' : 'the picture lifted with its menu (Save to Photos, Copy, Share…), if it is an image';
  else if (selectable) shows = `the word under the finger selected${selected ? ` ("${short(selected, 30)}")` : ''}, with its handles and the bar above it (Copy, ${android ? 'Share, Select all' : 'Look Up, Translate…'})`;
  else if (at.kind === 'words') shows = 'nothing: these words cannot be selected (user-select: none)';
  else shows = 'nothing of its own';
  const notes = [];
  if (!android && listeners > 0) notes.push(`This page listens for the "contextmenu" event here (${listeners} listener${listeners === 1 ? '' : 's'}). An iPhone sends none for a long press, so whatever that opens does not open on an iPhone; the page needs its own timer on the touch for that.`);
  if (android && menu === 'taken by the page' && at.kind === 'link') notes.push('The link\'s own menu (open in new tab, copy address) is not offered to people here: the page cancels it.');
  notes.push(`Not drawn in the picture: ${android ? 'Chrome\'s' : 'Safari\'s'} own menu, preview and selection handles (these browsers have none). What the page itself shows is in the picture.`);
  return {
    did: 'long press', heldMs: hold, on: at.kind, label: at.label, contextmenu: android ? menu : 'not sent (an iPhone sends none)', ...(selected ? { selected } : {}),
    touchEnded: system ? 'cancelled (the phone took the touch over)' : 'lifted, with no click', phoneShows: shows, notes,
    line: `long press (${hold} ms) on ${at.kind === 'nothing in particular' ? at.tag : `the ${at.kind}${at.label ? ` "${short(at.label, 40)}"` : ''}`}: ${phone} shows ${shows}`,
  };
}

export async function pinch(env, p, direction = 'out', factor = 2) {
  needTouch(env, 'A pinch');
  const { page, cdp, family } = env;
  const dir = String(direction || 'out').toLowerCase();
  if (!['out', 'in', 'reset'].includes(dir)) throw new Error('pinch takes: out (fingers apart, to enlarge), in (fingers together), or reset.');
  const f = Math.min(Math.max(Number(factor) || 2, 1.1), 5);
  const before = await page.evaluate(viewInPage);
  if (dir === 'reset') {
    await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: Math.min(1, before.scale) });
    const after = await page.evaluate(viewInPage);
    return { did: 'pinch reset', scale: [before.scale, after.scale], line: `the page is back at ${Math.round(after.scale * 100)}%`, notes: [] };
  }
  const at = await page.evaluate(atPointInPage, p);
  await page.evaluate(watchInPage);
  await cdp.send('Input.synthesizePinchGesture', { x: p.x, y: p.y, scaleFactor: dir === 'out' ? f : 1 / f, relativeSpeed: 800, gestureSourceType: 'touch' }).catch(() => {});
  await sleep(150);
  const seen = await page.evaluate(readWatchInPage);
  const android = isAndroid(family), apple = isApple(family);
  const notes = [];
  let browser, zoomed = false;
  const want = Math.min(Math.max(before.scale * (dir === 'out' ? f : 1 / f), Math.min(1, before.scale)), 5);
  if (seen.taken) browser = 'the page took the two fingers for itself (it cancels the touch moves), so the browser does not zoom; what the page did with them is in the picture';
  else if (at && !at.pinch) browser = `the browser does not zoom here: ${at.pinchWhy}, which switches pinch-zoom off on iPhone and Android alike`;
  else if (before.locked && (android || (apple && before.standalone) || (!android && !apple))) {
    browser = `the browser does not zoom: the page's viewport says ${before.locked}${android ? ', and Chrome on Android obeys that (unless the person switched on "Force enable zoom" in its accessibility settings)' : apple ? ', which an installed web app on an iPhone obeys' : ''}`;
    notes.push('People who need larger text cannot enlarge this page with their fingers. WCAG 1.4.4 asks that text can be enlarged to 200%.');
  } else if (Math.abs(want - before.scale) < 0.01) browser = dir === 'in' ? 'nothing: the page is already at its smallest' : 'nothing: the page is already at its largest';
  else {
    if (before.locked && apple) {
      await page.evaluate(liftZoomLimitsInPage);
      // Chromium works a page's zoom limits out again only when the window changes size: nudge it by a pixel.
      const size = page.viewportSize();
      if (size) { await page.setViewportSize({ width: size.width, height: size.height - 1 }).catch(() => {}); await page.setViewportSize(size).catch(() => {}); await sleep(120); }
      notes.push(`The page's viewport says ${before.locked}. Safari on an iPhone ignores that and lets people zoom, so the zoom is shown; Chrome on Android would refuse it. (To show it, the limit was taken out of this page's viewport setting until it is loaded again, and the page saw the window change size by a pixel and back.)`);
    }
    await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: want });
    await sleep(120);
    // Bring the place between the fingers into view, as the pinch itself does.
    const mid = await page.evaluate(viewInPage);
    const k = mid.scale;
    if (k > 1.01) {
      const wantLeft = Math.min(Math.max(p.x - mid.width / k / 2, 0), mid.width - mid.width / k), wantTop = Math.min(Math.max(p.y - mid.height / k / 2, 0), mid.height - mid.height / k);
      const dx = -(wantLeft - mid.left) * k, dy = -(wantTop - mid.top) * k;
      if (Math.abs(dx) + Math.abs(dy) > 8) {
        const from = { x: mid.width / 2, y: mid.height / 2 };
        await touch(cdp, 'touchStart', [from]);
        for (let i = 1; i <= 8; i++) { await touch(cdp, 'touchMove', [{ x: from.x + dx * i / 8, y: from.y + dy * i / 8 }]); await sleep(16); }
        await touch(cdp, 'touchEnd', []);
        await sleep(150);
      }
    }
    zoomed = true;
  }
  const after = await page.evaluate(viewInPage);
  if (zoomed) browser = `the browser zoomed the page from ${Math.round(before.scale * 100)}% to ${Math.round(after.scale * 100)}%${after.scale > 1.01 ? `; the picture shows the part around the fingers (${Math.round(after.width / after.scale)}x${Math.round(after.height / after.scale)} px of the page)` : ''}`;
  if (zoomed) notes.push('The two fingers were real touches; the zoom itself was then set to what they ask for (these browsers do not zoom from touches by themselves). "pinch reset" puts the page back.');
  return {
    did: `pinch ${dir}`, factor: f, on: at ? at.kind : null, fingersSeenByPage: seen.fingers, pageTookIt: seen.taken > 0, scale: [before.scale, after.scale], zoomed, viewport: before.viewport, notes,
    line: `pinch ${dir}${at && at.kind !== 'nothing in particular' ? ` on the ${at.kind}` : ''}: ${browser}`,
  };
}

export async function pull(env) {
  needTouch(env, 'A pull down');
  const { page, cdp, family } = env;
  const before = await page.evaluate(viewInPage);
  const url = page.url();
  const asked = [];
  const onRequest = (r) => { if (['fetch', 'xhr', 'document'].includes(r.resourceType())) asked.push(r.resourceType()); };
  page.on('request', onRequest);
  await page.evaluate(watchInPage);
  // A page that asks its server for things all by itself (a ticker, a chat, statistics) would pass for one that
  // refreshes on the pull. So it is first watched for half a second with no finger on it.
  await sleep(500);
  const atRest = asked.length; asked.length = 0;
  const x = Math.round(before.width / 2), y0 = Math.round(before.height * 0.22), dist = Math.round(before.height * 0.5), steps = 14;
  await touch(cdp, 'touchStart', [{ x, y: y0 }]);
  for (let i = 1; i <= steps; i++) { await touch(cdp, 'touchMove', [{ x, y: y0 + dist * i / steps }]); await sleep(30); }
  await sleep(250);
  await touch(cdp, 'touchEnd', []);
  await sleep(800);
  const seen = await page.evaluate(readWatchInPage).catch(() => ({ moves: 0, taken: 0 }));   // (gone if the page reloaded itself)
  const onPull = asked.length, own = onPull > 0 && !atRest;   // what the reload below asks for is not the page's doing
  const itself = asked.includes('document') ? 'loaded itself again' : onPull ? `asked its server for something (${onPull} request${onPull === 1 ? '' : 's'}${atRest ? `; it also does so with no finger on it, ${atRest} in the half second before, so these may have nothing to do with the pull` : ''})` : seen.taken ? 'took the pull for itself (it cancels the touch moves)' : null;
  const android = isAndroid(family), apple = isApple(family);
  const notes = [];
  let browser, reloaded = false;
  const off = ['contain', 'none'];
  const offBy = off.includes(before.overscroll.html) ? `overscroll-behavior-y: ${before.overscroll.html} on <html>` : off.includes(before.overscroll.body) ? `overscroll-behavior-y: ${before.overscroll.body} on <body>` : null;
  if (before.scrollY > 2) {
    page.off('request', onRequest);
    const now = await page.evaluate(() => Math.round(scrollY));
    return { did: 'pull', atTop: false, scrolled: [before.scrollY, now], pageItself: itself, browserRefresh: 'not at the top', reloaded: false, notes, line: `the page was ${before.scrollY} px down, so the pull scrolled it (to ${now} px). Pull again at the top to see what a refresh does` };
  }
  if (apple && before.standalone) browser = 'none: an installed web app on an iPhone has no pull-to-refresh of its own';
  else if (seen.taken) browser = 'none: the page cancels the touch moves, which keeps the browser\'s pull-to-refresh from starting';
  else if (offBy && android) browser = `none: ${offBy} switches Chrome's pull-to-refresh off`;
  else if (asked.includes('document')) browser = 'not needed: the page had already loaded itself again';
  else {
    if (offBy && apple) notes.push(`${offBy} switches the browser's pull-to-refresh off in Chrome on Android. Whether Safari honours it could not be checked here; the reload is shown as if it does not.`);
    await page.reload({ waitUntil: 'load', timeout: 45000 }).catch(() => {});
    reloaded = true;
    browser = `${android ? 'Chrome' : apple ? 'Safari' : 'the browser'} reloads the page (shown by reloading it: these browsers have no pull-to-refresh of their own)`;
    if (own) notes.push('The page asked its server for something on the pull AND the browser reloads it. If that was the page\'s own refresh, these are two refreshes for one pull, and whatever the page had just fetched is thrown away. "overscroll-behavior-y: contain" on the page\'s root switches the browser\'s off.');
  }
  page.off('request', onRequest);
  if (!reloaded && !itself) notes.push(apple && before.standalone ? 'Nothing refreshes this page on a pull: in an installed app on an iPhone the only way to load it anew is to close the app and open it again, unless the page offers a way itself.' : 'Nothing happens on a pull: the browser\'s refresh is off and the page has none of its own.');
  return {
    did: 'pull', atTop: true, pageItself: itself, browserRefresh: browser, reloaded, overscrollBehavior: before.overscroll, address: where(url), notes,
    line: `pull down from the top: ${itself ? `the page ${itself}; ` : ''}the browser's own refresh: ${browser}`,
  };
}

// A finger (or, without a touch screen, the mouse) put down at `from`, moved to `to`, and lifted.
// Things marked draggable="true", links and pictures are carried by the browser itself (dragstart ... drop, dragend),
// not by the page's mouse handlers. Carries out `act` and says whether the browser took something up and let it go.
export async function ownDrag(page, act) {
  const frames = [];   // those that can be watched
  await Promise.all(page.frames().map((f) => f.evaluate(() => {
    const d = window.__bridgeDrag = { started: false, ended: false };
    d.start = () => { d.started = true; }; d.end = () => { d.ended = true; };
    addEventListener('dragstart', d.start, true); addEventListener('drop', d.end, true); addEventListener('dragend', d.end, true);
  }).then(() => frames.push(f), () => {})));
  const seen = async (last) => {
    const all = (await Promise.all(frames.map((f) => f.evaluate((off) => {
      const d = window.__bridgeDrag; if (!d) return null;
      if (off) { removeEventListener('dragstart', d.start, true); removeEventListener('drop', d.end, true); removeEventListener('dragend', d.end, true); delete window.__bridgeDrag; }
      return { started: d.started, ended: d.ended };
    }, last).catch(() => null)))).filter(Boolean);
    return { started: all.some((d) => d.started), ended: all.some((d) => d.ended) || all.length < frames.length };   // a drop may also open another page
  };
  let did;
  try { did = await act(); } catch (e) { await seen(true); throw e; }
  for (let i = 0; i < 10; i++) { const n = await seen(false); if (!n.started || n.ended) break; await sleep(100); }
  return { did, ...(await seen(true)) };
}

export async function fingerDrag(env, from, to, { holdMs = 0, durationMs = 500 } = {}) {
  const { cdp, mouse } = env;
  const hold = Math.min(Math.max(Number(holdMs) || 0, 0), 5000), ms = Math.min(Math.max(Number(durationMs) || 500, 100), 5000), steps = 16;
  const at = (i) => ({ x: from.x + (to.x - from.x) * i / steps, y: from.y + (to.y - from.y) * i / steps });
  const fingers = env.touch && !!cdp;
  if (fingers) {
    await touch(cdp, 'touchStart', [from]);
    if (hold) await sleep(hold);
    for (let i = 1; i <= steps; i++) { await touch(cdp, 'touchMove', [at(i)]); await sleep(ms / steps); }
    await sleep(80);
    await touch(cdp, 'touchEnd', []);
  } else {
    await mouse.move(from.x, from.y);
    await mouse.down();
    if (hold) await sleep(hold);
    for (let i = 1; i <= steps; i++) { await mouse.move(at(i).x, at(i).y); await sleep(ms / steps); }
    await mouse.up();
  }
  const r = (p) => [Math.round(p.x), Math.round(p.y)];
  return { did: 'drag', with: fingers ? 'a finger (touch events)' : 'the mouse', from: r(from), to: r(to), heldMs: hold, tookMs: ms, line: `dragged with ${fingers ? 'a finger' : 'the mouse'} from ${r(from).join(',')} to ${r(to).join(',')}${hold ? `, after holding for ${hold} ms` : ''}` };
}

// What "back" does here. how: 'back' or 'edge' (the iPhone's swipe from the left edge: the same thing there).
export async function back(env, { how = 'back' } = {}) {
  const { page, cdp, family } = env;
  const android = env.touch && isAndroid(family), apple = env.touch && isApple(family);
  const by = android ? 'Android\'s back button (or back gesture)' : apple ? (how === 'edge' ? 'the swipe from the left edge' : 'Safari\'s back arrow (or the swipe from the left edge)') : 'the browser\'s back button';
  const before = await page.evaluate(openThingsInPage).catch(() => []);
  const from = page.url();
  const marker = `m${Date.now()}${Math.round(Math.random() * 1e6)}`;
  await page.evaluate((m) => { window.__bridge_same_document = m; }, marker).catch(() => {});
  const name = (t) => `${t.kind}${t.label ? ` "${short(t.label, 40)}"` : ''}`;
  const top = before.length ? before[before.length - 1] : null;
  const notes = [];
  let did, line;
  const closed = android && !(env.keyboard && env.keyboard.up) ? await page.evaluate(closeTopInPage).catch(() => null) : null;
  if (android && env.keyboard && env.keyboard.up) {
    const was = await env.keyboard.hide();
    did = 'closed the keyboard';
    line = `back closed the on-screen keyboard${was ? ` (${was})` : ''}: on Android it does that first, and the page stays as it was`;
  } else if (closed && closed.refused) {
    did = 'refused';
    line = `back asked ${name(closed)} to close and the page refused (it cancels the request); nothing changed`;
  } else if (closed) {
    did = 'closed it';
    line = `back closed ${closed.kind === 'full screen' ? 'full screen' : name(closed)}: Android's back button closes a modal <dialog>, a popover or full screen by itself, and the page stayed`;
  } else {
    let canGo = null;
    if (cdp) { try { const h = await cdp.send('Page.getNavigationHistory'); canGo = h.currentIndex > 0 && !(h.currentIndex === 1 && /^about:blank/.test(h.entries[0].url)); } catch {} }
    if (canGo === false) did = 'nowhere';
    else {
      await page.goBack({ waitUntil: 'load', timeout: 30000 }).catch(() => {});
      await sleep(350);
      // (the blank page a new tab starts with is not somewhere a person can go back to)
      if (/^about:blank/.test(page.url())) { await page.goForward({ waitUntil: 'load', timeout: 30000 }).catch(() => {}); canGo = false; }
      const same = await page.evaluate((m) => window.__bridge_same_document === m, marker).catch(() => false);
      did = canGo === false || (same && page.url() === from && canGo === null) ? 'nowhere' : same ? 'view' : 'page';
    }
    const after = did === 'nowhere' ? before : await page.evaluate(openThingsInPage).catch(() => []);
    const still = top && after.some((t) => t.kind === top.kind && t.label === top.label);
    const to = page.url();
    if (did === 'nowhere') {
      line = `there is nothing to go back to in this tab, so on a phone back now leaves the site${env.installed ? ' (an installed app closes)' : ' (the browser shows the tab or app that came before)'}${top ? `, while ${name(top)} is open: back does not close it` : ''}`;
      if (top) notes.push(`${name(top)} is not tied to the back button. People press back to close what is in front of them; here that takes them out of the site. (Opening it with history.pushState and closing it on "popstate", or a real <dialog> shown with showModal(), ties it to back${apple ? '; on an iPhone only the first does' : ''}.)`);
    } else if (did === 'page') {
      line = top ? `back left the page (${where(from)}) for the one before (${where(to)}) while ${name(top)} was open: it is not tied to the back button, so pressing back to close it loses the page` : `back went to the page before: ${where(to)}`;
      if (top) notes.push(`What was typed or chosen on ${where(from)} may be gone. (Opening ${top.kind} with history.pushState and closing it on "popstate" ties it to back.)`);
    } else if (top && !still) line = `back closed ${name(top)} and the page stayed${to !== from ? ` (the address went back to ${where(to)})` : ''}: the page ties it to the back button`;
    else if (top) line = `back changed the view (${where(from)} to ${where(to)}) and ${name(top)} stayed open over it`;
    else line = `back went to the view before (${where(to)}) without loading a page`;
    did = did === 'nowhere' ? 'left the site' : did === 'page' ? 'went to the page before' : top && !still ? 'closed it' : 'went to the view before';
  }
  if (android) notes.push('A close watcher that the page made itself (new CloseWatcher()) is not seen here; on Android back would ask it first.');
  if (apple && top && /dialog|popover/.test(top.kind) && !/closed/.test(did)) notes.push('An iPhone has no back button and nothing there closes a dialog for the page: only the page\'s own close control does, or history if the page uses it.');
  const open = await page.evaluate(openThingsInPage).catch(() => []);
  return { did, by, wasOpen: before, open, from: where(from), to: where(page.url()), notes, line: `${by}: ${line}` };
}
