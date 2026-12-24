// What a page felt of a finger. iOS hands touches only to a page that listens for them, and learns of a listener only
// when the page is next drawn, so this one is there from the page's start (network.mjs) and not put in just before a tap.
export const listenScript = `(() => {
  if (window.__bridge_touch) return;
  const t = window.__bridge_touch = {}, place = (o) => [o.clientX, o.clientY];
  const on = (e) => {
    if (!e.isTrusted || !t.on) return;
    if (e.type === 'touchstart') t.at ||= place(e.changedTouches[0]);
    else if (e.type === 'click') { t.click = true; t.at ||= place(e); }
    else if (!t.end) { t.end = e.type; t.since = Date.now(); setTimeout(() => { t.kept = e.defaultPrevented; }); }
  };
  for (const kind of ['touchstart', 'touchend', 'touchcancel', 'click']) addEventListener(kind, on, { capture: true, passive: true });
})()`;
// Before a tap at x, y: forget what was, and note what lies there. tells: the page can say what happens there (not in a
// frame of another site). clicks: something that Safari makes a click for.
export const feelScript = (x, y) => `(async () => {
  const late = !window.__bridge_touch;
  ${listenScript};
  if (late) await new Promise((ok) => { requestAnimationFrame(() => requestAnimationFrame(ok)); setTimeout(ok, 500); });
  const e = document.elementFromPoint(${Number(x)}, ${Number(y)}), t = window.__bridge_touch;
  Object.assign(t, { on: true, at: null, end: null, since: 0, click: false, kept: false, tells: !(e && /^(IFRAME|OBJECT|EMBED|FRAME)$/.test(e.tagName)), clicks: !!(e && e.closest('a[href],button,input,summary,[role=button]')) });
  return true;
})()`;
export const feltScript = `(() => { const t = window.__bridge_touch; return t && t.on ? { tells: t.tells, clicks: t.clicks, at: t.at, end: t.end, ago: t.end ? Date.now() - t.since : 0, click: t.click, kept: t.kept, scale: visualViewport.scale } : null; })()`;

// Two fingers at x, y. When the page's size stays as it was, either the page takes them itself (a map: "own") or iOS
// lost them. Safari enlarges a page unless something at that place forbids it (touch-action) or a script stops it.
export const twoFingersScript = (x, y) => `(async () => {
  const e = document.elementFromPoint(${Number(x)}, ${Number(y)}), t = window.__bridge_two = { own: !!(e && /^(IFRAME|OBJECT|EMBED|FRAME)$/.test(e.tagName)) };
  for (let n = e; n && n.nodeType === 1; n = n.parentElement || (n.getRootNode() || {}).host) if (!/auto|manipulation|pinch-zoom/.test(getComputedStyle(n).touchAction || 'auto')) t.own = true;
  const kinds = ['touchstart', 'touchmove', 'gesturestart', 'gesturechange'];
  const on = (ev) => { if (!ev.touches || ev.touches.length > 1) setTimeout(() => { if (ev.defaultPrevented) t.own = true; }); };
  for (const k of kinds) addEventListener(k, on, { capture: true, passive: true });
  t.stop = () => { for (const k of kinds) removeEventListener(k, on, { capture: true }); };
  await new Promise((ok) => { requestAnimationFrame(() => requestAnimationFrame(ok)); setTimeout(ok, 500); });
  return true;
})()`;
export const twoFeltScript = `(() => { const t = window.__bridge_two; if (!t) return null; t.stop(); delete window.__bridge_two; return { own: t.own }; })()`;
