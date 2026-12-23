// Several windows and tabs in one session (docs/tabs.md).
//
//   tabs                 which tabs are open, and which one is in front
//   tab 2                look at tab 2 (the one in front before is told that it is hidden, as a browser does)
//   tab new [ADDRESS]    the person opens another tab (on this page's address unless one is given)
//   tab close [N]        close the tab in front, or tab N
//
// A tab that the page opens (a link with target="_blank", window.open) comes to the front as it does for a
// person, and the result says so. One that the page opens without a tap or click is what a browser's pop-up
// blocker stops: it is closed and reported. Tabs share the session's cookies and storage, as in one browser.
//
// This module keeps the list; the session decides what is in front (session.mjs).

// Steps in which a person touches the page: what a page opens then, a browser lets through.
export const GESTURES = new Set(['click', 'tap', 'press', 'fill', 'human', 'longpress', 'drag', 'keys', 'signin', 'upload', 'download', 'back', 'edgeswipe', 'share', 'watch']);
// How long after a tap a page may still open a window (Chrome and Firefox: about five seconds).
export const ACTIVATION_MS = 5000;
// Safari is stricter: about a second.
export const SAFARI_MS = 1500;
export const MAX_TABS = 8;
// How long a step waits for a tab that the page has asked for and that has not begun to arrive (a slow site).
export const TAB_WAIT_MS = 10000;

// In every page: note when the page asks for a new tab (window.open, a link or form with a target), so that the
// step which caused it can wait for it. A browser shows the new tab at once, empty; the session hears of it only
// when its page begins to arrive, which on a slow site is after the step would have ended.
export const opensInPage = () => {
  if (window.__bridgeOpens) return;
  const st = { n: 0, events: [] };
  try { Object.defineProperty(window, '__bridgeOpens', { value: st }); } catch { return; }
  const own = (t) => !t || /^_(self|parent|top)$/i.test(t);
  const open = window.open;
  if (typeof open === 'function') {
    window.open = function (url, target, ...more) {
      const w = open.call(this, url, target, ...more);
      try { if (!own(target === undefined ? '_blank' : String(target)) && w !== window) st.n++; } catch {}
      return w;
    };
  }
  const base = () => { const b = document.querySelector('base[target]'); return b ? b.getAttribute('target') : ''; };
  // Whether the page stopped the tap is known only after its own handlers ran: looked at when the session asks.
  addEventListener('click', (e) => {
    try {
      const a = e.target && e.target.closest && e.target.closest('a[href], area[href]');
      if (a && !own(a.getAttribute('target') || base()) && !/^javascript:/i.test(a.getAttribute('href') || '')) st.events.push(e);
    } catch {}
  }, true);
  addEventListener('submit', (e) => {
    try {
      const t = (e.submitter && e.submitter.getAttribute('formtarget')) || (e.target && e.target.getAttribute && e.target.getAttribute('target')) || base();
      if (!own(t)) st.events.push(e);
    } catch {}
  }, true);
};
// Read and reset: how many new tabs the page has asked for since the last time.
export const opensAsked = () => {
  const st = window.__bridgeOpens;
  if (!st) return 0;
  const n = st.n + st.events.filter((e) => !e.defaultPrevented).length;
  st.n = 0; st.events.length = 0;
  return n;
};
// A page of the browser itself, not one a person has as a tab: Edge's Downloads panel (edge://downloads-hub), which
// Edge opens over the window when a file arrives, the developer tools, an extension's page.
export const ownPage = (url) => /^(edge|chrome|chrome-untrusted|chrome-extension|devtools|moz-extension|webkit-extension):/i.test(String(url || ''));

export class Tabs {
  constructor() { this.list = []; this.n = 0; this.events = []; this.context = null; }

  // A new browser window (a new device, a restart): the tabs of the old one are gone with it.
  // Returns how many other tabs were lost.
  // The browser window is about to be closed (before a new one is opened).
  leaving() { this.lost = Math.max(this.list.length - 1, 0); this.context = null; this.list = []; this.events = []; }
  watch(context) {
    const lost = this.lost || 0;
    this.lost = 0; this.list = []; this.n = 0; this.events = []; this.context = context;
    for (const p of context.pages()) this.add(p, context);
    context.on('page', (p) => this.add(p, context));
    return lost;
  }
  add(p, context) {
    if (context !== this.context || this.list.some((t) => t.page === p)) return null;
    if (ownPage(p.url())) return null;
    const t = { n: ++this.n, page: p, by: 'page', at: Date.now(), loadedAt: 0, hidden: false, quiet: false };
    this.list.push(t);
    this.events.push({ kind: 'opened', t });
    // A new document has no tap of its own yet: what it opens by itself is a pop-up.
    p.on('domcontentloaded', () => { t.loadedAt = Date.now(); });
    p.on('close', () => {
      const i = this.list.indexOf(t);
      if (i < 0 || context !== this.context) return;
      this.list.splice(i, 1);
      t.closedAt = Date.now();
      if (!t.quiet) this.events.push({ kind: 'closed', t });
    });
    return t;
  }
  // A tab the session itself opened: no news.
  adopt(p) {
    const t = this.of(p) || this.add(p, this.context);
    if (!t) return null;
    t.by = 'session';
    this.events = this.events.filter((e) => e.t !== t);
    return t;
  }
  // Not a tab after all (a page of the browser itself): forgotten without news, and left open.
  drop(t) { t.quiet = true; const i = this.list.indexOf(t); if (i >= 0) this.list.splice(i, 1); this.events = this.events.filter((e) => e.t !== t); }
  of(p) { return this.list.find((t) => t.page === p) || null; }
  number(n) { return this.list.find((t) => t.n === Number(n)) || null; }
  take() { const e = this.events; this.events = []; return e; }
  // Close without news (the session closes it itself).
  async close(t) { t.quiet = true; await t.page.close().catch(() => {}); const i = this.list.indexOf(t); if (i >= 0) this.list.splice(i, 1); }

  async describe(front) {
    const out = [];
    for (const t of this.list) {
      const title = await t.page.title().catch(() => '');
      out.push({ tab: t.n, title: title.slice(0, 80), address: t.page.url(), front: t.page === front, openedBy: t.by === 'session' ? 'the session' : 'the page' });
    }
    return out;
  }
}

const name = (d) => `tab ${d.tab}${d.title ? ` "${d.title}"` : ''} (${d.address})`;
export function tabsLine(list) {
  const front = list.find((d) => d.front), behind = list.filter((d) => !d.front);
  if (list.length === 1) return `1 tab open: ${name(list[0])}`;
  return `${list.length} tabs open; in front: ${front ? name(front) : 'none'}; behind: ${behind.map(name).join(', ')}`;
}
